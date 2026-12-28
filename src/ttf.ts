// TrueType reader and subsetter. Only the glyphs a document uses are
// embedded, hinting is stripped (PDF viewers don't need it), and only the six
// tables a PDF viewer reads are written: a typical subset is 3-15 KB.

import type { Face } from './face.ts';
import type { Writer } from './pdf.ts';
import { COMPLEX, RTL, shape, shaperReady, type Glyph } from './shape.ts';
import { fail, num } from './util.ts';

const EMPTY = new Uint8Array(0);

const tag = (v: DataView, o: number): string => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
const bits = (n: number): number => (n ? (n & 1) + bits(n >> 1) : 0);

/** Position of glyph `g` in a sorted OpenType list of glyphs or glyph ranges, -1 when absent. */
const find = (v: DataView, o: number, n: number, size: number, g: number, range = false): number => {
  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    const r = o + m * size;
    if (g < v.getUint16(r)) hi = m - 1;
    else if (g > v.getUint16(range ? r + 2 : r)) lo = m + 1;
    else return m;
  }
  return -1;
};

const covered = (v: DataView, o: number, g: number): number => {
  const ranges = v.getUint16(o) === 2;
  const i = find(v, o + 4, v.getUint16(o + 2), ranges ? 6 : 2, g, ranges);
  const r = o + 4 + i * 6;
  return i < 0 || !ranges ? i : v.getUint16(r + 4) + g - v.getUint16(r);
};

const glyphClass = (v: DataView, o: number, g: number): number => {
  if (v.getUint16(o) === 1) {
    const i = g - v.getUint16(o + 2);
    return i >= 0 && i < v.getUint16(o + 4) ? v.getUint16(o + 6 + i * 2) : 0;
  }
  const i = find(v, o + 4, v.getUint16(o + 2), 6, g, true);
  return i < 0 ? 0 : v.getUint16(o + 4 + i * 6 + 4);
};

/** Advance change of `l` before `r` in one pair subtable, or undefined when the next one decides. */
const pair = (v: DataView, o: number, l: number, r: number): number | undefined => {
  const c = covered(v, o + v.getUint16(o + 2), l);
  if (c < 0) return undefined;
  const f1 = v.getUint16(o + 4);
  const adv = bits(f1 & 3) * 2; // x and y placement come before the advance
  const rec = (bits(f1) + bits(v.getUint16(o + 6))) * 2;
  if (v.getUint16(o) === 1) {
    const set = o + v.getUint16(o + 10 + c * 2);
    const i = find(v, set + 2, v.getUint16(set), 2 + rec, r);
    return i < 0 ? undefined : v.getInt16(set + 2 + i * (2 + rec) + 2 + adv);
  }
  const c1 = glyphClass(v, o + v.getUint16(o + 8), l);
  const c2 = glyphClass(v, o + v.getUint16(o + 10), r);
  return v.getInt16(o + 16 + (c1 * v.getUint16(o + 14) + c2) * rec + adv);
};

const asText = (u: number | string): string => (typeof u === 'number' ? String.fromCodePoint(u) : u);

/**
 * The text each shaped glyph stands for. A syllable's letters go to its glyphs
 * in reading order, whatever order they are drawn in, so copied text is right.
 * A glyph without text would show up as a stray character in some viewers.
 */
const clusterTexts = (gl: Glyph[], textOf: (c: number) => string): string[] => {
  const at = new Map<number, number[]>();
  gl.forEach((x, i) => (at.get(x.c) || at.set(x.c, []).get(x.c)!).push(i));
  const out: string[] = [];
  for (const [c, ids] of at) {
    const t = textOf(c);
    let ch = [...t];
    // right-to-left glyphs come last letter first
    if (RTL.test(t)) ids.reverse();
    // one Indic vowel sign can be drawn as two glyphs around its letter
    else if (ch.length < ids.length) ch = [...t.normalize('NFD')];
    ids.forEach((id, n) => (out[id] = (n === ids.length - 1 ? ch.slice(n).join('') : ch[n]) || '\u200b'));
  }
  return out;
};

class TTF implements Face {
  b: Uint8Array;
  v: DataView;
  t: Record<string, [number, number]> = {};
  upm: number;
  asc: number;
  desc: number;
  lh: number;
  nhm: number;
  long: boolean;
  ps: string;
  box: number[];
  cap: number;
  ital: number;
  look: (cp: number) => number;
  cpg = new Map<number, number>();
  // per-document subset state (reset by fork)
  map = new Map<number, number>([[0, 0]]);
  /** further codes of a glyph that stands for more than one text */
  alt = new Map<string, number>();
  gids: number[] = [0];
  uni: (number | string)[] = [0];
  /** shaped text cache, shared by every document */
  sc = new Map<string, Glyph[]>();
  /** encoded string piece per character, per document */
  ec = new Map<number, string>();
  /** word widths in 1/1000 em, shared by every document */
  wc = new Map<string, number>();
  /** kerning lookups (the file offsets of their subtables), and the pairs read so far */
  kl?: number[][];
  kc = new Map<number, number>();

  constructor(b: Uint8Array) {
    // a Node Buffer's slice() is a view, not a copy: work on a plain Uint8Array
    b = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const sig = v.getUint32(0);
    if (sig === 0x4f54544f) fail('CFF-based .otf fonts are not supported yet; use a TrueType (.ttf) font');
    if (sig !== 0x10000 && sig !== 0x74727565) fail('not a TrueType font (use .ttf, not .woff/.woff2/.ttc)');
    this.b = b;
    this.v = v;
    for (let i = 0, n = v.getUint16(4); i < n; i++) {
      const r = 12 + i * 16;
      this.t[String.fromCharCode(b[r], b[r + 1], b[r + 2], b[r + 3])] = [v.getUint32(r + 8), v.getUint32(r + 12)];
    }
    for (const k of ['head', 'hhea', 'hmtx', 'maxp', 'cmap', 'loca', 'glyf']) if (!this.t[k]) fail(`font has no ${k} table`);
    const h = this.t.head[0];
    const hh = this.t.hhea[0];
    const u = this.upm = v.getUint16(h + 18);
    this.box = [v.getInt16(h + 36), v.getInt16(h + 38), v.getInt16(h + 40), v.getInt16(h + 42)].map((x) => Math.round((x * 1000) / u));
    this.long = v.getInt16(h + 50) === 1;
    const asc = v.getInt16(hh + 4);
    const desc = v.getInt16(hh + 6);
    this.asc = asc / u;
    this.desc = desc / u;
    this.lh = (asc - desc + v.getInt16(hh + 8)) / u;
    this.nhm = v.getUint16(hh + 34);
    const os2 = this.t['OS/2'];
    this.cap = Math.round(((os2 && v.getUint16(os2[0]) >= 2 ? v.getInt16(os2[0] + 88) : asc) * 1000) / u);
    this.ital = this.t.post ? v.getInt32(this.t.post[0] + 4) / 65536 : 0;
    this.ps = this.name() || 'Font';
    this.look = this.cmap();
  }

  name(): string {
    const nt = this.t.name;
    if (!nt) return '';
    const v = this.v;
    const o = nt[0];
    const strs = o + v.getUint16(o + 4);
    for (let i = 0, n = v.getUint16(o + 2); i < n; i++) {
      const r = o + 6 + i * 12;
      if (v.getUint16(r + 6) !== 6) continue;
      const p = v.getUint16(r);
      const len = v.getUint16(r + 8);
      const s = strs + v.getUint16(r + 10);
      let out = '';
      if (p === 3 || p === 0) for (let k = 0; k < len; k += 2) out += String.fromCharCode(v.getUint16(s + k));
      else for (let k = 0; k < len; k++) out += String.fromCharCode(this.b[s + k]);
      out = out.replace(/[^A-Za-z0-9-]/g, '');
      if (out) return out;
    }
    return '';
  }

  cmap(): (cp: number) => number {
    const v = this.v;
    const c = this.t.cmap[0];
    let best = -1;
    let sub = 0;
    let sym = false;
    for (let i = 0, n = v.getUint16(c + 2); i < n; i++) {
      const pid = v.getUint16(c + 4 + i * 8);
      const eid = v.getUint16(c + 6 + i * 8);
      const s = c + v.getUint32(c + 8 + i * 8);
      const f = v.getUint16(s);
      const score = f === 12 && (pid === 0 || eid === 10) ? 3 : f === 4 && (pid === 0 || eid === 1) ? 2 : f === 4 && pid === 3 && eid === 0 ? 1 : 0;
      if (score > best) (best = score), (sub = s), (sym = score === 1);
    }
    if (best <= 0 && !sym) fail('font has no Unicode character map');
    if (v.getUint16(sub) === 12) {
      const n = v.getUint32(sub + 12);
      const g = sub + 16;
      return (cp) => {
        let lo = 0;
        let hi = n - 1;
        while (lo <= hi) {
          const m = (lo + hi) >> 1;
          const r = g + m * 12;
          if (cp < v.getUint32(r)) hi = m - 1;
          else if (cp > v.getUint32(r + 4)) lo = m + 1;
          else return v.getUint32(r + 8) + cp - v.getUint32(r);
        }
        return 0;
      };
    }
    const seg = v.getUint16(sub + 6) >> 1;
    const ends = sub + 14;
    const starts = ends + seg * 2 + 2;
    const deltas = starts + seg * 2;
    const ranges = deltas + seg * 2;
    const f4 = (cp: number): number => {
      if (cp > 0xffff) return 0;
      let lo = 0;
      let hi = seg - 1;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (v.getUint16(ends + m * 2) < cp) lo = m + 1;
        else hi = m;
      }
      const start = v.getUint16(starts + lo * 2);
      if (start > cp || v.getUint16(ends + lo * 2) < cp) return 0;
      const d = v.getUint16(deltas + lo * 2);
      const ro = v.getUint16(ranges + lo * 2);
      if (!ro) return (cp + d) & 0xffff;
      const g = v.getUint16(ranges + lo * 2 + ro + (cp - start) * 2);
      return g ? (g + d) & 0xffff : 0;
    };
    return sym ? (cp) => f4(cp) || f4(0xf000 | cp) : f4;
  }

  gid(cp: number): number {
    let g = this.cpg.get(cp);
    if (g === undefined) this.cpg.set(cp, (g = this.look(cp)));
    return g;
  }

  adv(g: number): number {
    const m = this.t.hmtx[0];
    return this.v.getUint16(m + 4 * (g < this.nhm ? g : this.nhm - 1));
  }

  width(cp: number): number {
    return (this.adv(this.gid(cp)) * 1000) / this.upm;
  }

  has(cp: number): boolean {
    return this.gid(cp) !== 0;
  }

  /** GPOS pair kerning of the scripts that are drawn without shaping. */
  kernLookups(): number[][] {
    const v = this.v;
    const gpos = this.t.GPOS?.[0];
    if (!gpos) return [];
    const scripts = gpos + v.getUint16(gpos + 4);
    const features = gpos + v.getUint16(gpos + 6);
    const lookups = gpos + v.getUint16(gpos + 8);
    const ids = new Set<number>();
    for (let i = 0, n = v.getUint16(scripts); i < n; i++) {
      const r = scripts + 2 + i * 6;
      if (!/^(DFLT|latn|cyrl|grek)$/.test(tag(v, r))) continue;
      const script = scripts + v.getUint16(r + 4);
      const lang = v.getUint16(script);
      if (!lang) continue;
      for (let k = 0, m = v.getUint16(script + lang + 4); k < m; k++) {
        const f = features + 2 + v.getUint16(script + lang + 6 + k * 2) * 6;
        if (tag(v, f) !== 'kern') continue;
        const o = features + v.getUint16(f + 4);
        for (let q = 0, c = v.getUint16(o + 2); q < c; q++) ids.add(v.getUint16(o + 4 + q * 2));
      }
    }
    return [...ids].sort((a, b) => a - b).map((id) => {
      const l = lookups + v.getUint16(lookups + 2 + id * 2);
      const type = v.getUint16(l);
      const subs: number[] = [];
      for (let i = 0, n = v.getUint16(l + 4); i < n; i++) {
        let o = l + v.getUint16(l + 6 + i * 2);
        // type 9 points at a subtable further away than 16 bits reach
        const t = type === 9 ? v.getUint16(o + 2) : type;
        if (type === 9) o += v.getUint32(o + 4);
        // the first value record must be able to hold an advance
        if (t === 2 && v.getUint16(o + 4) & 4) subs.push(o);
      }
      return subs;
    }).filter((x) => x.length);
  }

  /** Kerning between two characters, in font units. Spaces are measured on their own, so they never kern. */
  kern(a: number, b: number): number {
    if (a <= 32 || b <= 32) return 0;
    if (!this.kl) {
      try {
        this.kl = this.kernLookups();
      } catch {
        this.kl = []; // a damaged table: draw the text without kerning
      }
    }
    if (!this.kl.length) return 0;
    const l = this.gid(a);
    const r = this.gid(b);
    const key = l * 65536 + r;
    let k = this.kc.get(key);
    if (k === undefined) {
      k = 0;
      for (const subs of this.kl) {
        for (const o of subs) {
          const x = pair(this.v, o, l, r);
          if (x === undefined) continue;
          k += x;
          break;
        }
      }
      if (this.kc.size > 50000) this.kc.clear();
      this.kc.set(key, k);
    }
    return k;
  }

  /** Glyphs for `s` when it needs shaping and HarfBuzz is loaded; otherwise null. */
  glyphs(s: string): Glyph[] | null {
    if (!COMPLEX.test(s) || !shaperReady()) return null;
    let g = this.sc.get(s);
    if (!g) {
      if (this.sc.size > 20000) this.sc.clear();
      this.sc.set(s, (g = shape(this.b, s)));
    }
    return g;
  }

  measure(s: string): number | undefined {
    const gl = this.glyphs(s);
    let w = 0;
    if (!gl) {
      if (COMPLEX.test(s)) return undefined; // HarfBuzz is not loaded yet
      let last = 0;
      for (const ch of s) {
        const cp = ch.codePointAt(0)!;
        w += this.adv(this.gid(cp)) + this.kern(last, cp);
        last = cp;
      }
    } else for (const x of gl) w += x.ax;
    return (w * 1000) / this.upm;
  }

  /** The glyph's two-byte code in a PDF literal string (escaped), recording it in the subset. */
  id(g: number, text: number | string): string {
    if (!g) return '\0\0'; // missing glyph: never give it text
    let n = this.map.get(g);
    if (n === undefined) {
      n = this.gids.length;
      this.map.set(g, n);
      this.gids.push(g);
      this.uni.push(text);
    } else if (text && this.uni[n] !== text) {
      const u = this.uni[n];
      if (!u) this.uni[n] = text;
      else if (typeof text === 'string' ? asText(u) !== text : typeof u === 'string' && u !== asText(text)) {
        // A code has one text, so the glyph gets another code to stand for other text.
        const key = g + '|' + text;
        n = this.alt.get(key);
        if (n === undefined) {
          this.alt.set(key, (n = this.gids.length));
          this.gids.push(g);
          this.uni.push(text);
        }
      }
    }
    return esc(n >> 8) + esc(n & 255);
  }

  w1000(g: number): number {
    return Math.round((this.adv(g) * 1000) / this.upm);
  }

  show(s: string, size: number): string {
    const gl = this.glyphs(s);
    if (!gl) {
      let r = '(';
      let kerned = false;
      let last = 0;
      const ec = this.ec;
      for (let i = 0; i < s.length; i++) {
        let cp = s.charCodeAt(i);
        if (cp >= 0xd800 && cp < 0xdc00) (cp = s.codePointAt(i)!), i++;
        let e = ec.get(cp);
        if (e === undefined) ec.set(cp, (e = this.id(this.gid(cp), cp)));
        const k = this.kern(last, cp);
        if (k) (r += `)${num((-k * 1000) / this.upm)}(`), (kerned = true);
        r += e;
        last = cp;
      }
      return kerned ? `[${r})]TJ` : r + ')Tj';
    }
    // Shaped: glyph ids in visual order, each cluster's text spread over its glyphs
    // (for copy and search), advances and mark offsets as TJ adjustments, and
    // vertical mark offsets as text rise.
    const k = 1000 / this.upm;
    const starts = [...new Set(gl.map((x) => x.c))].sort((a, b) => a - b);
    const end = (c: number) => starts.find((x) => x > c) ?? s.length;
    const texts = clusterTexts(gl, (c) => s.slice(c, end(c)));
    let out = '';
    let tj = '';
    let str = '';
    let adj = 0;
    let rise = 0;
    // consecutive glyphs share one string; an adjustment closes it
    const move = () => {
      if (!adj) return;
      if (str) (tj += `(${str})`), (str = '');
      tj += num(adj);
      adj = 0;
    };
    const flush = () => {
      if (str) (tj += `(${str})`), (str = '');
      if (tj) out += `[${tj}]TJ `;
      tj = '';
    };
    gl.forEach((x, i) => {
      const r = Math.round((x.dy * k * size) / 10) / 100;
      if (r !== rise) {
        move();
        flush();
        out += `${num(r)} Ts `;
        rise = r;
      }
      const dx = Math.round(x.dx * k);
      adj -= dx;
      move();
      str += this.id(x.g, texts[i]);
      adj = this.w1000(x.g) - Math.round(x.ax * k) + dx;
    });
    flush();
    if (rise) out += '0 Ts';
    else out = out.trimEnd();
    return out;
  }

  fork(): Face {
    const f = Object.create(this) as TTF;
    f.map = new Map([[0, 0]]);
    f.alt = new Map();
    f.gids = [0];
    f.uni = [0];
    f.ec = new Map();
    return f;
  }

  /** right-to-left text in this string? */
  rtl(s: string): boolean {
    return RTL.test(s);
  }

  emit(w: Writer, tag: string): number {
    const { b, v, t, gids } = this;
    const loca = t.loca[0];
    const glyf = t.glyf[0];
    const at = (g: number) => (this.long ? v.getUint32(loca + g * 4) : v.getUint16(loca + g * 2) * 2);
    const glyphs: Uint8Array[] = [];
    // gids grows while we walk it: composite glyphs pull in their parts
    for (let i = 0; i < gids.length; i++) {
      const s = glyf + at(gids[i]);
      const e = glyf + at(gids[i] + 1);
      if (e <= s) {
        glyphs.push(EMPTY);
        continue;
      }
      let d = b.slice(s, e);
      const dv = new DataView(d.buffer);
      const nc = dv.getInt16(0);
      if (nc >= 0) {
        const p = 10 + nc * 2;
        const il = dv.getUint16(p);
        if (il) {
          const nd = new Uint8Array(d.length - il);
          nd.set(d.subarray(0, p));
          nd.set(d.subarray(p + 2 + il), p + 2);
          d = nd;
        }
      } else {
        let p = 10;
        let f = 0;
        let fp = 0;
        do {
          fp = p;
          f = dv.getUint16(p);
          const cg = dv.getUint16(p + 2);
          let n = this.map.get(cg);
          if (n === undefined) {
            n = gids.length;
            this.map.set(cg, n);
            gids.push(cg);
            this.uni.push(0);
          }
          dv.setUint16(p + 2, n);
          p += 4 + (f & 1 ? 4 : 2) + (f & 8 ? 2 : f & 0x40 ? 4 : f & 0x80 ? 8 : 0);
        } while (f & 0x20);
        dv.setUint16(fp, f & ~0x100);
        d = d.subarray(0, p);
      }
      glyphs.push(d);
    }

    const n = gids.length;
    let gl = 0;
    for (const g of glyphs) gl += (g.length + 3) & ~3;
    const gt = new Uint8Array(gl);
    const lt = new DataView(new ArrayBuffer((n + 1) * 4));
    const ht = new DataView(new ArrayBuffer(n * 4));
    const m = t.hmtx[0];
    let o = 0;
    glyphs.forEach((g, i) => {
      lt.setUint32(i * 4, o);
      gt.set(g, o);
      o += (g.length + 3) & ~3;
      const og = gids[i];
      ht.setUint16(i * 4, this.adv(og));
      ht.setInt16(i * 4 + 2, og < this.nhm ? v.getInt16(m + og * 4 + 2) : v.getInt16(m + this.nhm * 4 + (og - this.nhm) * 2));
    });
    lt.setUint32(n * 4, o);
    const copy = (k: string, len?: number) => b.slice(t[k][0], t[k][0] + (len ?? t[k][1]));
    const head = copy('head', 54);
    const hd = new DataView(head.buffer);
    hd.setUint32(8, 0);
    hd.setInt16(50, 1);
    const hhea = copy('hhea', 36);
    new DataView(hhea.buffer).setUint16(34, n);
    const maxp = copy('maxp');
    new DataView(maxp.buffer).setUint16(4, n);
    const file = sfnt([
      ['glyf', gt],
      ['head', head],
      ['hhea', hhea],
      ['hmtx', new Uint8Array(ht.buffer)],
      ['loca', new Uint8Array(lt.buffer)],
      ['maxp', maxp],
    ]);

    const name = tag + '+' + this.ps;
    const ff = w.stream(`/Length1 ${file.length}`, file);
    const fd = w.put(
      `<</Type/FontDescriptor/FontName/${name}/Flags ${this.ital ? 68 : 4}/FontBBox[${this.box.join(' ')}]/ItalicAngle ${num(this.ital)}/Ascent ${Math.round(this.asc * 1000)}/Descent ${Math.round(this.desc * 1000)}/CapHeight ${this.cap}/StemV 80/FontFile2 ${ff} 0 R>>`,
    );
    let ws = '';
    for (let i = 0; i < n; i++) ws += this.w1000(gids[i]) + ' ';
    const cid = w.put(
      `<</Type/Font/Subtype/CIDFontType2/BaseFont/${name}/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/FontDescriptor ${fd} 0 R/W[0[${ws}]]/CIDToGIDMap/Identity>>`,
    );
    const tu = w.stream('', toUnicode(this.uni));
    return w.put(`<</Type/Font/Subtype/Type0/BaseFont/${name}/Encoding/Identity-H/DescendantFonts[${cid} 0 R]/ToUnicode ${tu} 0 R>>`);
  }
}

const sfnt = (tables: [string, Uint8Array][]): Uint8Array => {
  const n = tables.length;
  let size = 12 + n * 16;
  for (const [, d] of tables) size += (d.length + 3) & ~3;
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  const sr = 2 ** Math.floor(Math.log2(n)) * 16;
  v.setUint32(0, 0x10000);
  v.setUint16(4, n);
  v.setUint16(6, sr);
  v.setUint16(8, Math.log2(sr / 16));
  v.setUint16(10, n * 16 - sr);
  let o = 12 + n * 16;
  tables.forEach(([tag, d], i) => {
    const r = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[r + k] = tag.charCodeAt(k);
    out.set(d, o);
    let sum = 0;
    for (let k = 0; k < d.length; k += 4) sum = (sum + v.getUint32(o + k)) >>> 0;
    v.setUint32(r + 4, sum);
    v.setUint32(r + 8, o);
    v.setUint32(r + 12, d.length);
    o += (d.length + 3) & ~3;
  });
  return out;
};

const hex4 = (n: number) => n.toString(16).padStart(4, '0');
const utf16 = (cp: number) =>
  cp > 0xffff ? hex4(0xd800 + ((cp - 0x10000) >> 10)) + hex4(0xdc00 + ((cp - 0x10000) & 0x3ff)) : hex4(cp);

/** a byte inside a PDF literal string */
const esc = (b: number): string => (b === 40 || b === 41 || b === 92 ? '\\' + String.fromCharCode(b) : b === 13 ? '\\r' : String.fromCharCode(b));

const toUnicode = (uni: (number | string)[]): Uint8Array => {
  const pairs: string[] = [];
  uni.forEach((u, i) => {
    if (!u) return;
    let h = '';
    if (typeof u === 'number') h = utf16(u);
    else for (let k = 0; k < u.length; k++) h += hex4(u.charCodeAt(k));
    if (h) pairs.push(`<${hex4(i)}><${h}>`);
  });
  let body = '';
  for (let i = 0; i < pairs.length; i += 100) {
    const chunk = pairs.slice(i, i + 100);
    body += `${chunk.length} beginbfchar\n${chunk.join('\n')}\nendbfchar\n`;
  }
  const s =
    '/CIDInit/ProcSet findresource begin 12 dict begin begincmap/CIDSystemInfo<</Registry(Adobe)/Ordering(UCS)/Supplement 0>>def/CMapName/Adobe-Identity-UCS def/CMapType 2 def\n1 begincodespacerange\n<0000><ffff>\nendcodespacerange\n' +
    body +
    'endcmap CMapName currentdict/CMap defineresource pop end end';
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};

export const parseTTF = (b: Uint8Array): Face => new TTF(b);
