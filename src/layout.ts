// Flexbox, the parts documents use: direction, grow/shrink/basis, justify,
// align, gap, min/max, absolute and relative position. Defaults follow
// react-pdf (column, stretch, flexShrink 1) so existing templates look the same.

import type { Box, FontRef, Line, Run, Tok } from './build.ts';
import { stdFace } from './face.ts';
import { breaks } from './registry.ts';
import { COMPLEX } from './shape.ts';
import { len, type Len, type Style } from './style.ts';

// Box values read on every layout pass, gathered once per style object.
// Lists without percentages are kept as numbers and returned as they are.
interface Sz { p: Len[]; m: Len[]; pn?: number[]; mn?: number[]; b: number[]; mm: Len[] }
const SZ = new WeakMap<Style, Sz>();
const fixed = (a: Len[]) => {
  for (let i = 0; i < 4; i++) if (typeof a[i] === 'object') return undefined;
  return [+a[0]! || 0, +a[1]! || 0, +a[2]! || 0, +a[3]! || 0];
};
const sz = (s: Style): Sz => {
  let c = SZ.get(s);
  if (!c) {
    const p = [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft] as Len[];
    const m = [s.marginTop, s.marginRight, s.marginBottom, s.marginLeft] as Len[];
    const b = [+s.borderTopWidth! || 0, +s.borderRightWidth! || 0, +s.borderBottomWidth! || 0, +s.borderLeftWidth! || 0];
    SZ.set(s, (c = { p, m, pn: fixed(p), mn: fixed(m), b, mm: [s.maxWidth, s.minWidth, s.maxHeight, s.minHeight] as Len[] }));
  }
  return c;
};

export const sides = (s: Style, pre: 'padding' | 'margin', ref: number): number[] => {
  const c = sz(s);
  return (pre === 'padding' ? c.pn : c.mn) || (pre === 'padding' ? c.p : c.m).map((v) => len(v, ref) || 0);
};

export const borders = (s: Style): number[] => sz(s).b;

const clamp = (v: number, s: Style, a: 'Width' | 'Height', ref: number) => {
  const mm = sz(s).mm;
  const i = a === 'Width' ? 0 : 2;
  if (mm[i] === undefined && mm[i + 1] === undefined) return v;
  const mx = len(mm[i], ref);
  const mn = len(mm[i + 1], ref);
  if (mx !== undefined && v > mx) v = mx;
  if (mn !== undefined && v < mn) v = mn;
  return v;
};

// text ---------------------------------------------------------------------

export const textW = (r: Run, s: string): number => {
  const f = r.f.face!;
  const ls = r.ls ? r.ls * s.length : 0;
  const wc = f.wc;
  let w = wc?.get(s);
  if (w === undefined) {
    const m = f.measure?.(s);
    if (m !== undefined) w = m;
    else {
      w = 0;
      for (let i = 0; i < s.length; i++) {
        let cp = s.charCodeAt(i);
        if (cp >= 0xd800 && cp < 0xdc00) (cp = s.codePointAt(i)!), i++;
        w += f.width(cp);
      }
    }
    // complex-script text measured before HarfBuzz loaded is not cached
    if (wc && !(m === undefined && f.measure && COMPLEX.test(s))) {
      if (wc.size > 50000) wc.clear();
      wc.set(s, w);
    }
  }
  return (w * r.size) / 1000 + ls;
};

/** The built-in font that stands in for characters no other font of a run has. */
const builtIn = (f: FontRef): FontRef => ({ ...f, face: stdFace('Helvetica', f.w >= 600, f.i) });

const LETTER = /\p{L}/u;
const MARK = /[\p{M}\u200c\u200d]/u;

/** Whether the run's only font lacks a letter, or a character that the built-in font has. */
const lacks = (r: Run): boolean => {
  const face = r.f.face!;
  const std = stdFace('Helvetica', false, false)!;
  if (face === std) return false;
  for (let i = 0; i < r.t.length; i++) {
    const cp = r.t.codePointAt(i)!;
    if (cp > 0xffff) i++;
    // control characters and soft hyphens are not drawn from another font
    if (cp > 32 && cp !== 0xad && !face.has(cp) && (std.has(cp) || LETTER.test(String.fromCodePoint(cp)))) return true;
  }
  return false;
};

/** Split a run with a fallback chain into runs of one font each. Spaces and
 * punctuation every font has stay with the font around them. A letter no font
 * has prints as a dot, without its vowel signs. Other missing characters keep
 * the font's box: a dot for a currency sign would change the number after it. */
const byFont = (r: Run): Run[] => {
  if (!r.fb) return [r];
  const chain = [...r.fb, builtIn(r.f)];
  const out: Run[] = [];
  let cur: FontRef | null = null;
  let t = '';
  let dot = false;
  for (let ch of r.t) {
    let cp = ch.codePointAt(0)!;
    const none = cp > 127 && !chain.some((x) => x.face!.has(cp));
    if (none && dot && MARK.test(ch)) continue;
    if ((dot = none && LETTER.test(ch))) (ch = '.'), (cp = 46);
    // spaces and punctuation stay with the font around them when it has them
    let f: FontRef | null = cur && (cp <= 32 || cp === 0xa0 || (!/[\p{L}\p{N}]/u.test(ch) && cur.face!.has(cp))) ? cur : null;
    if (!f) for (const x of chain) if (x.face!.has(cp)) { f = x; break; }
    f ||= r.fb[0];
    if (f !== cur && t) out.push({ ...r, t, f: cur!, fb: undefined, own: r.f }), (t = '');
    cur = f;
    t += ch;
  }
  if (t) out.push({ ...r, t, f: cur!, fb: undefined, own: r.f });
  return out;
};

// Words (ending at a space or after a hyphen), runs of spaces/tabs, and line
// breaks. A word that starts a run right after another word is glued to it.
const tokens = (b: Box): Tok[] => {
  if (b.tok) return b.tok;
  const out: Tok[] = [];
  for (const r0 of b.runs!) {
    for (const r of r0.fb ? byFont(r0) : lacks(r0) ? byFont({ ...r0, fb: [r0.f] }) : [r0]) {
      const s = r.t;
      const n = s.length;
      let i = 0;
      while (i < n) {
        const c = s.charCodeAt(i);
        let j = i + 1;
        let k: 0 | 1 | 2;
        if (c === 13) {
          if (s.charCodeAt(j) !== 10) {
            i = j; // a lone carriage return is dropped
            continue;
          }
          j++;
          k = 2;
        } else if (c === 10) k = 2;
        else if (c === 32 || c === 9) {
          for (let d; j < n && ((d = s.charCodeAt(j)) === 32 || d === 9); ) j++;
          k = 1;
        } else {
          // the first character always belongs to the word, even a hyphen
          for (; j < n; j++) {
            const d = s.charCodeAt(j);
            if (d === 32 || d === 9 || d === 10 || d === 13) break;
            // The callback needs the full word, including internal hyphens.
            if (!breaks.hyphenate && d === 45 && s.charCodeAt(j - 1) !== 40) {
              j++;
              break;
            }
          }
          k = 0;
        }
        let t = s.slice(i, j);
        if (k === 1 && t.includes('\t')) t = t.replace(/\t/g, ' ');
        const prev = out[out.length - 1];
        const g = k === 0 && i === 0 && prev !== undefined && prev.k === 0 && prev.t.charCodeAt(prev.t.length - 1) !== 45;
        // A callback can hand back plain spaces for the non-breaking ones in a pasted name: wrap there.
        const cb = k === 0 && /[\u00a0\u202f]/.test(t) ? b.p.hyphenationCallback || breaks.hyphenate : undefined;
        const spaced = cb && t.replace(/[\u00a0\u202f]/g, ' ');
        const parts = cb?.(t);
        if (parts?.some((x: string) => x.includes(' ')) && parts.join('') === spaced) {
          spaced!.split(/( +)/).filter(Boolean).forEach((x: string, q: number) => out.push({ r, t: x, w: textW(r, x), k: x[0] === ' ' ? 1 : 0, g: g && !q }));
        } else out.push({ r, t, w: k === 2 ? 0 : textW(r, t), k, g });
        i = j;
      }
    }
  }
  return (b.tok = out);
};

const lineH = (r: Run): number => {
  const lh = r.lh;
  return lh === undefined ? r.f.face!.lh * r.size : typeof lh === 'number' ? lh : lh.m * r.size;
};

const mkLine = (t: Tok[], w: number, end: boolean, fallback: Run): Line => {
  let h = 0;
  let a = 0;
  const runs = t.length ? t : [{ r: fallback } as Tok];
  for (const { r } of runs) {
    // in a line of set height a taller fallback font must not push the baseline down
    const f = ((r.lh !== undefined && r.own) || r.f).face!;
    const lh = lineH(r);
    h = Math.max(h, lh);
    a = Math.max(a, f.asc * r.size);
  }
  return { t, w, h, a, end };
};

/** Greedy line breaking at spaces and after hyphens; over-long words break anywhere. */
const wrap = (b: Box, max: number): Line[] => {
  const toks = tokens(b);
  const lines: Line[] = [];
  const first = b.runs![0];
  if (!first) return lines;
  const ws = b.inh.whiteSpace || b.s.whiteSpace;
  const pre = ws === 'pre' || ws === 'pre-wrap';
  if (ws === 'nowrap' || ws === 'pre') max = Infinity;
  let cur: Tok[] = [];
  let cw = 0;
  let sp: Tok[] = [];
  let sw = 0;
  let gaps = 0;
  // Set once a line of the paragraph is left too short for its spaces to stretch to the width.
  // Some addresses start a new line of a one-line field with a long run of spaces; see `word`.
  let short = false;
  const push = (end: boolean) => {
    short = !end && (short || max - cw > 27 * gaps);
    if (cw > max && gaps) {
      const scale = 1 - (cw - max) / gaps;
      cur = cur.map(t => t.k === 1 ? { ...t, w: t.w * scale, r: { ...t.r } } : t);
      cw = max;
    }
    lines.push(mkLine(cur, cw, end, first));
    gaps = 0;
    cur = [];
    cw = 0;
    sp = [];
    sw = 0;
  };
  const word = (tk: Tok | Tok[], trailing = 0) => {
    const u = Array.isArray(tk) ? tk : [tk];
    let w = 0;
    for (const x of u) w += x.w;
    // Tighten spaces before breaking a line. Count the final space when
    // measuring the paragraph, but leave it out of the painted line.
    const room = pre ? 0 : Math.max(0, (gaps + sw - 2 * trailing) / 3);
    // After a short line, a run of 3+ spaces is taken as a typed line break: wrap there when leaving
    // the line short is nearer the width than squeezing the next word in, as react-pdf's best fit does.
    const typedBreak = short && cw + sw + w > max &&
      sp.some(x => x.t.length > 2 && 2 * (max - cw - sw) < 3 * (cw + sw + w + x.w / x.t.length - max));
    if (cur.length && (cw + sw + w > max + room + (trailing ? 0.05 : 1e-6) || typedBreak)) push(false);
    else if (cur.length) cur.push(...sp), (cw += sw), (gaps += sw);
    sp = [];
    sw = 0;
    cur.push(...u);
    cw += w;
  };
  for (let i = 0; i < toks.length; i++) {
    let tk = toks[i];
    if (tk.k === 0 && toks[i + 1]?.g) {
      // a word made of several runs (another font or style mid-word) breaks as one
      const u = [tk];
      while (toks[i + 1]?.g) u.push(toks[++i]);
      word(u);
      continue;
    }
    // Prefer a space for ordinary words. For long words, try the registered
    // break points before moving the entire word to the next line.
    if (tk.k === 0 && !pre && breaks.hyphenate && tk.w > max / 2 &&
        cw + sw + tk.w > max + (gaps + sw) / 2 && !/^\d+$/.test(tk.t)) {
      const parts = breaks.hyphenate(tk.t);
      if (parts?.length > 1 && parts.join('') === tk.t) {
        const cuts: number[] = [];
        let n = 0;
        for (const part of parts) {
          n += part.length;
          // A callback using split('') can split a surrogate pair.
          if (part && n < tk.t.length && !/[\uD800-\uDBFF]/.test(tk.t[n - 1])) cuts.push(n);
        }
        const original = tk.t;
        let start = 0, next = 0;
        const prefix = (cut: number) => original.slice(start, cut) + (original[cut - 1] === '-' ? '' : '-');
        while (next < cuts.length && cw + sw + tk.w > max) {
          const room = max - cw - sw + (gaps + sw) / 3;
          let lo = next, hi = cuts.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            // Allow a thousandth of an em per gap for small font metric differences.
            const candidate = prefix(cuts[mid]);
            const slack = original.includes('-') && !COMPLEX.test(candidate) ? tk.r.size * 0.001 * (candidate.length - 1) : 0;
            if (textW(tk.r, candidate) <= room + slack) lo = mid + 1;
            else hi = mid;
          }
          if (lo === next) {
            if (!cur.length) break;
            push(false);
            continue;
          }
          const cut = cuts[lo - 1];
          const t = prefix(cut);
          const w = textW(tk.r, t);
          const r = w > room && t.length > 1 ? { ...tk.r, ls: tk.r.ls - (w - room) / (t.length - 1) } : tk.r;
          word({ ...tk, r, t, w: Math.min(w, room) });
          push(false);
          start = cut;
          next = lo;
          const rest = original.slice(start);
          tk = { ...tk, t: rest, w: textW(tk.r, rest) };
        }
      }
    }
    if (tk.k === 2) push(true);
    else if (tk.k === 1) {
      if (cur.length) sp.push(tk), (sw += tk.w);
      else if (pre) cur.push(tk), (cw += tk.w);
    } else if (tk.w > max && max > 0 && !pre && (/^\d([\d.]*%|\d+)$/.test(tk.t)
      ? tk.t.length < 4 || tk.t.endsWith('%') || tk.w - max <= tk.r.size * 0.1 * (tk.t.length - 1) || b.p.hyphenationCallback?.(tk.t)?.length === 1
      : tk.w - max <= tk.r.size * 0.1 * (tk.t.length - 1) && !COMPLEX.test(tk.t) && (b.p.hyphenationCallback || breaks.hyphenate)?.(tk.t)?.length === 1)) {
      // Keep short numeric identifiers intact with at most 0.1 em tightening per gap.
      // Up to three digits (row numbers), a percentage, or a number the text's own callback
      // keeps whole, never split: what still does not fit overflows. Other words the callback
      // keeps whole are tightened only when that makes them fit.
      const gapsN = tk.t.length - 1;
      const cut = Math.min(tk.r.size * 0.1, (tk.w - max) / gapsN);
      word({ ...tk, r: { ...tk.r, ls: tk.r.ls - cut }, w: tk.w - cut * gapsN });
    } else if (tk.w > max && max > 0) {
      // break an over-long word into pieces that fit
      let piece = '';
      for (const ch of tk.t) {
        const w = textW(tk.r, piece + ch);
        if (piece && w > max) {
          word({ r: tk.r, t: piece, w: textW(tk.r, piece), k: 0 });
          piece = ch;
        } else piece += ch;
      }
      if (piece) word({ r: tk.r, t: piece, w: textW(tk.r, piece), k: 0 });
    } else word(tk, i === toks.length - 2 && toks[i + 1].k === 1 ? toks[i + 1].w : 0);
  }
  // A newline already flushed the preceding line, including an explicit blank line.
  if (cur.length || !lines.length) push(true);
  const ml = b.p.maxLines;
  if (!ml || lines.length <= ml) return lines;
  const out = lines.slice(0, ml);
  if ((b.s.textOverflow || b.inh.textOverflow) === 'ellipsis') {
    // drop words (then characters) from the last line until "…" fits
    const last = out[ml - 1];
    const t = [...last.t];
    const r = (t[t.length - 1] || last.t[0])?.r || first;
    const ew = textW(r, '…');
    let w = last.w;
    while (t.length && w + ew > max + 1e-6) {
      const x = t[t.length - 1];
      if (x.k === 0 && x.t.length > 1 && t.length === 1) {
        const s = x.t.slice(0, -1);
        t[0] = { ...x, t: s, w: textW(x.r, s) };
        w = t[0].w;
      } else (t.pop(), (w -= x.w));
    }
    while (t.length && t[t.length - 1].k === 1) w -= t.pop()!.w;
    t.push({ r, t: '…', w: ew, k: 0 });
    out[ml - 1] = mkLine(t, w + ew, true, first);
  }
  return out;
};

// intrinsic widths -----------------------------------------------------------

/** An image made shorter by its maximum height is narrower too. Its padding counts towards that height. */
const fitMaxH = (b: Box, w: number): number => {
  const img = b.k === 'img' && b.ir?.img;
  const s = b.s;
  if (!img || s.width !== undefined || typeof s.maxHeight !== 'number') return w;
  const P = sides(s, 'padding', 0);
  const B = borders(s);
  return Math.min(w, (Math.max(0, s.maxHeight - P[0] - P[2] - B[0] - B[2]) * img.w) / img.h + P[1] + P[3] + B[1] + B[3]);
};

/** Content width left for the children of `b` when it may be `ref` wide. */
const innerRef = (b: Box, ref: number): number => {
  const P = sides(b.s, 'padding', 0);
  const B = borders(b.s);
  return Math.max(0, ref - P[1] - P[3] - B[1] - B[3]);
};

/** max-content width: the widest the box wants to be. */
export const maxContent = (b: Box, ref = 0): number => {
  if (!ref && b.mc !== undefined) return b.mc;
  const s = b.s;
  const P = sides(s, 'padding', 0);
  const B = borders(s);
  let w = len(s.width, ref);
  if (w === undefined) {
    let c = 0;
    if (b.k === 'text') {
      let line = 0;
      for (const t of tokens(b)) t.k === 2 ? ((c = Math.max(c, line)), (line = 0)) : (line += t.w);
      c = Math.max(c, line);
    } else if (b.k === 'img') {
      const img = b.ir!.img;
      const h = len(s.height, 0);
      c = !img ? 0 : h !== undefined ? (h * img.w) / img.h : img.w;
    } else {
      const row = String(s.flexDirection || 'column').startsWith('row');
      let n = 0;
      for (const k of b.c) {
        if (k.abs) continue;
        const m = sides(k.s, 'margin', 0);
        const inner = Math.max(0, ref - P[1] - P[3] - B[1] - B[3]);
        let kw = maxContent(k, inner) + m[1] + m[3];
        // A fractional label in a shrink-to-fit column can wrap after the
        // column shrinks. Reserve its natural width when the parent has room.
        if (!row && inner && k.k === 'text' && typeof k.s.width === 'object' && k.s.width.p > 0) {
          const natural = maxContent({ ...k, mc: undefined, s: { ...k.s, width: undefined } });
          kw = Math.max(kw, Math.min(inner, natural / k.s.width.p));
        }
        c = row ? c + kw : Math.max(c, kw);
        n++;
      }
      if (row && n > 1) c += (len(s.columnGap, 0) || 0) * (n - 1);
    }
    w = c + P[1] + P[3] + B[1] + B[3];
  }
  w = clamp(w, s, 'Width', ref);
  if (s.height === undefined) w = fitMaxH(b, w);
  if (!ref) b.mc = w;
  return w;
};

const explicitW = (b: Box, ref: number): number | undefined => {
  let w = len(b.s.width, ref);
  const img = b.k === 'img' && b.ir!.img;
  if (w === undefined && img) {
    const h = len(b.s.height, 0);
    if (h !== undefined) w = (h * img.w) / img.h;
  }
  return w === undefined ? undefined : clamp(w, b.s, 'Width', ref);
};

const explicitH = (b: Box, ref: number | undefined): number | undefined => {
  const h = b.s.height;
  if (h === undefined || (typeof h === 'object' && ref === undefined)) return undefined;
  return clamp(len(h, ref || 0)!, b.s, 'Height', ref || 0);
};

// layout ---------------------------------------------------------------------

/** Lay out `b` at border-box width W (and height H when fixed); children get positions relative to b. */
export const layout = (b: Box, W: number, H?: number, ref = W): void => {
  const s = b.s;
  const P = sides(s, 'padding', ref);
  const B = borders(s);
  const iw = Math.max(0, W - P[1] - P[3] - B[1] - B[3]);
  const vy = P[0] + P[2] + B[0] + B[2];
  const ih = H === undefined ? undefined : Math.max(0, H - vy);
  b.w = W;
  let ch = 0;
  if (b.k === 'text') {
    if (!b.pre && b.lw !== iw) (b.lines = wrap(b, iw)), (b.lw = iw);
    for (const l of b.lines!) ch += l.h;
  } else if (b.k === 'img') {
    const img = b.ir!.img;
    ch = ih ?? (img ? (iw * img.h) / img.w : 0);
  } else ch = flow(b, iw, ih, P[3] + B[3], P[0] + B[0]);
  b.h = H ?? clamp(ch + vy, s, 'Height', 0);
  // minHeight made the box taller than its content: place the children in the final height.
  // Wrapped lines stay at the top, as in react-pdf.
  if (b.k === 'view' && H === undefined && b.h > ch + vy + 1e-6 && s.flexWrap !== 'wrap') flow(b, iw, b.h - vy, P[3] + B[3], P[0] + B[0]);
  // absolutely positioned children, against the padding box
  if (b.c.some((c) => c.abs)) {
    const pw = W - B[1] - B[3];
    const phh = b.h - B[0] - B[2];
    for (const c of b.c) {
      if (!c.abs) continue;
      const cs = c.s;
      const [mt, mr, mb, ml] = sides(cs, 'margin', pw);
      const l = len(cs.left, pw);
      const r = len(cs.right, pw);
      const t = len(cs.top, phh);
      const bt = len(cs.bottom, phh);
      const cw = explicitW(c, pw) ?? (l !== undefined && r !== undefined ? Math.max(0, pw - l - r - ml - mr) : Math.min(maxContent(c), pw));
      layout(c, cw, explicitH(c, phh) ?? (t !== undefined && bt !== undefined ? Math.max(0, phh - t - bt - mt - mb) : undefined), pw);
      c.x = B[3] + (l !== undefined ? l + ml : r !== undefined ? pw - r - cw - mr : P[3] + ml);
      c.y = B[0] + (t !== undefined ? t + mt : bt !== undefined ? phh - bt - c.h - mb : P[0] + mt);
    }
  }
};

const JUSTIFY = (jc: string, free: number, n: number): [number, number] =>
  free <= 0 || n === 0 ? [0, 0]
  : jc === 'center' ? [free / 2, 0]
  : jc === 'flex-end' ? [free, 0]
  : jc === 'space-between' ? [0, n > 1 ? free / (n - 1) : 0]
  : jc === 'space-around' ? [free / n / 2, free / n]
  : jc === 'space-evenly' ? [free / (n + 1), free / (n + 1)]
  : [0, 0];

const flow = (b: Box, iw: number, ih: number | undefined, ox: number, oy: number): number => {
  const s = b.s;
  const dir = String(s.flexDirection || 'column');
  const row = dir.startsWith('row');
  const kids = b.c.filter((c) => !c.abs);
  if (dir.endsWith('reverse')) kids.reverse();
  const ai = s.alignItems || 'stretch';
  const jc = s.justifyContent || 'flex-start';
  const gap = len(row ? s.columnGap : s.rowGap, iw) || 0;
  const n = kids.length;
  // what the percentage widths of the children are taken from
  const pw = b.pr ?? iw;
  const M = kids.map((c) => sides(c.s, 'margin', iw));
  const al = (c: Box) => (c.s.alignSelf && c.s.alignSelf !== 'auto' ? c.s.alignSelf : ai);

  if (!row) {
    let y = 0;
    const widths: number[] = [];
    kids.forEach((c, i) => {
      const m = M[i];
      const a = al(c);
      const avail = iw - m[1] - m[3];
      const stretch = a === 'stretch' && c.k !== 'img' && !c.s.autoLeft && !c.s.autoRight;
      const fixedW = explicitW(c, pw);
      let cw = fixedW ?? (stretch ? avail : Math.min(maxContent(c), avail));
      c.pr = stretch && fixedW === undefined && b.pr !== undefined ? innerRef(c, b.pr - m[1] - m[3]) : undefined;
      cw = fitMaxH(c, cw);
      widths.push(cw);
      layout(c, cw, explicitH(c, ih), iw);
      y += m[0] + m[2] + c.h + (i ? gap : 0);
    });
    let lead = 0;
    let between = 0;
    if (ih !== undefined) {
      let free = ih - y;
      let g = 0;
      for (const c of kids) g += c.s.flexGrow || 0;
      if (free > 0 && g > 0) {
        kids.forEach((c, i) => {
          if (c.s.flexGrow) layout(c, widths[i], c.h + (free * c.s.flexGrow) / g, iw);
        });
        free = 0;
      }
      [lead, between] = JUSTIFY(jc, free, n);
      y = Math.max(y, ih);
    }
    let cy = oy + lead;
    kids.forEach((c, i) => {
      const m = M[i];
      const a = al(c);
      const space = iw - m[1] - m[3] - c.w;
      const offset = c.s.autoLeft ? Math.max(0, space) / (c.s.autoRight ? 2 : 1)
        : c.s.autoRight ? 0 : a === 'center' ? space / 2 : a === 'flex-end' ? space : 0;
      c.x = ox + m[3] + offset;
      c.y = cy + m[0];
      cy = c.y + c.h + m[2] + gap + between;
      shift(c, iw, ih);
    });
    return y;
  }

  if (s.flexWrap === 'wrap') {
    // Resolve nested percentage cells against the available line width.
    // Use the same bases for line breaking and final placement.
    const bases = kids.map((c) => basisW(c, pw, iw) ?? explicitW(c, pw) ?? Math.min(iw, maxContent(c, pw)));
    // break into lines at each child's base size, then lay out each line as its own row
    const rg = len(s.rowGap, iw) || 0;
    const lines: number[][] = [[]];
    let used = 0;
    kids.forEach((c, i) => {
      const w = bases[i] + M[i][1] + M[i][3];
      const cur = lines[lines.length - 1];
      if (cur.length && used + gap + w > iw + 1e-6) lines.push([i]), (used = w);
      else cur.push(i), (used += (cur.length > 1 ? gap : 0) + w);
    });
    let y = 0;
    lines.forEach((ix, k) => {
      for (const i of ix) kids[i].flexLine = k;
      if (k) y += rg;
      y += rowLine(b, ix.map((i) => kids[i]), ix.map((i) => M[i]), iw, lines.length === 1 ? ih : undefined, ox, oy + y, gap, al, ix.map((i) => bases[i]));
    });
    return ih !== undefined ? Math.max(y, ih) : y;
  }
  return rowLine(b, kids, M, iw, ih, ox, oy, gap, al);
};

/** flexBasis of a row's child. Never less than its padding and borders, so `flex: 1` columns share only what is left. */
const basisW = (c: Box, pw: number, iw: number): number | undefined => {
  const v = len(c.s.flexBasis, pw);
  if (v === undefined) return v;
  const P = sides(c.s, 'padding', iw);
  const B = borders(c.s);
  return Math.max(v, P[1] + P[3] + B[1] + B[3]);
};

const rowLine = (b: Box, kids: Box[], M: number[][], iw: number, ih: number | undefined, ox: number, oy: number, gap: number, al: (c: Box) => string, bases?: number[]): number => {
  const jc = b.s.justifyContent || 'flex-start';
  const n = kids.length;
  // Intrinsic columns resolve percentage descendants against the container
  // before flex shrink distributes negative space across siblings.
  const pw = b.pr ?? iw;
  const size = bases ?? kids.map((c) => basisW(c, pw, iw) ?? explicitW(c, pw) ?? maxContent(c, pw));
  const natural = size.slice();
  let used = gap * Math.max(0, n - 1);
  kids.forEach((c, i) => (used += size[i] + M[i][1] + M[i][3]));
  let free = iw - used;
  if (free > 0) {
    let g = 0;
    for (const c of kids) g += c.s.flexGrow || 0;
    if (g > 0) {
      kids.forEach((c, i) => c.s.flexGrow && (size[i] = clamp(size[i] + (free * c.s.flexGrow) / g, c.s, 'Width', iw)));
      free = 0;
    }
  } else if (free < 0) {
    let sh = 0;
    kids.forEach((c, i) => (sh += (c.s.flexShrink ?? 1) * size[i]));
    if (sh > 0) {
      kids.forEach((c, i) => {
        const k = (c.s.flexShrink ?? 1) * size[i];
        size[i] = clamp(Math.max(0, size[i] + (free * k) / sh), c.s, 'Width', iw);
      });
    }
    free = 0;
  }
  let lineHt = 0;
  kids.forEach((c, i) => {
    // A box as wide as its content was measured with its children's percentages taken from
    // this row, so lay them out from the row too. Taking them from the box would apply them twice.
    const own = c.k === 'view' && c.s.flexBasis === undefined && c.s.width === undefined ? natural[i] : 0;
    c.pr = own && size[i] <= own + 1e-6 ? (innerRef(c, pw) * size[i]) / own : undefined;
    layout(c, size[i], explicitH(c, ih), iw);
    lineHt = Math.max(lineHt, c.h + M[i][0] + M[i][2]);
  });
  if (ih !== undefined) lineHt = ih;
  kids.forEach((c, i) => {
    const m = M[i];
    if (al(c) === 'stretch' && c.s.height === undefined && c.k !== 'img') {
      const want = clamp(lineHt - m[0] - m[2], c.s, 'Height', 0);
      if (want !== c.h) needsRelayout(c) ? layout(c, c.w, want, iw) : (c.h = want);
    }
  });
  let rest = iw;
  kids.forEach((c, i) => (rest -= c.w + M[i][1] + M[i][3]));
  rest -= gap * Math.max(0, n - 1);
  // Auto margins take the free space before justifyContent does.
  let autos = 0;
  if (rest > 0) for (const c of kids) autos += +!!c.s.autoLeft + +!!c.s.autoRight;
  const each = autos ? rest / autos : 0;
  const [lead, between] = JUSTIFY(jc, autos ? 0 : rest, n);
  let x = ox + lead;
  kids.forEach((c, i) => {
    const m = M[i];
    const a = al(c);
    const space = lineHt - m[0] - m[2] - c.h;
    c.x = x + m[3] + (c.s.autoLeft ? each : 0);
    c.y = oy + m[0] + (a === 'center' ? space / 2 : a === 'flex-end' ? space : 0);
    x = c.x + c.w + m[1] + (c.s.autoRight ? each : 0) + gap + between;
    shift(c, iw, ih);
  });
  return lineHt;
};

/**
 * Re-place the children of a column box whose sizes are already known (as
 * after a layout at the same width), and return the content height. For
 * pagination: later pages reuse the first layout instead of redoing it.
 * Returns undefined when the box isn't a plain column (then lay it out).
 */
export const restack = (b: Box, W: number): number | undefined => {
  const s = b.s;
  if (s.flexDirection && s.flexDirection !== 'column') return undefined;
  const P = sides(s, 'padding', W);
  const B = borders(s);
  const iw = Math.max(0, W - P[1] - P[3] - B[1] - B[3]);
  const gap = len(s.rowGap, iw) || 0;
  let cy = P[0] + B[0];
  let first = true;
  for (const c of b.c) {
    if (c.abs) continue;
    const m = sides(c.s, 'margin', iw);
    c.y = cy + m[0];
    if (!first) c.y += gap;
    first = false;
    cy = c.y + c.h + m[2];
    const cs = c.s;
    if (cs.top !== undefined || cs.bottom !== undefined) c.y += len(cs.top, 0) ?? -(len(cs.bottom, 0) || 0);
  }
  return cy - P[0] - B[0];
};

const needsRelayout = (c: Box): boolean =>
  c.k === 'view' && ((c.s.justifyContent && c.s.justifyContent !== 'flex-start') || c.c.some((k) => k.s.flexGrow || k.abs || k.s.alignSelf));

/** position: relative offsets */
const shift = (c: Box, iw: number, ih: number | undefined) => {
  const s = c.s;
  if (s.top !== undefined || s.left !== undefined || s.right !== undefined || s.bottom !== undefined) {
    c.x += len(s.left, iw) ?? -(len(s.right, iw) || 0);
    c.y += len(s.top, ih || 0) ?? -(len(s.bottom, ih || 0) || 0);
  }
};
