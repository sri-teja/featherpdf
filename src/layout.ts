// Flexbox, the parts documents use: direction, grow/shrink/basis, justify,
// align, gap, min/max, absolute and relative position. Defaults follow
// react-pdf (column, stretch, flexShrink 1) so existing templates look the same.

import type { Box, Line, Run, Tok } from './build.ts';
import { len, type Style } from './style.ts';

const SIDES = ['Top', 'Right', 'Bottom', 'Left'];

export const sides = (s: Style, pre: string, ref: number): number[] =>
  SIDES.map((k) => len(s[pre + k], ref) || 0);

export const borders = (s: Style): number[] => SIDES.map((k) => (s['border' + k + 'Width'] as number) || 0);

const clamp = (v: number, s: Style, a: string, ref: number) => {
  const mx = len(s['max' + a], ref);
  const mn = len(s['min' + a], ref);
  if (mx !== undefined && v > mx) v = mx;
  if (mn !== undefined && v < mn) v = mn;
  return v;
};

// text ---------------------------------------------------------------------

const textW = (r: Run, s: string): number => {
  const f = r.f.face!;
  let w = 0;
  let n = 0;
  for (let i = 0; i < s.length; i++, n++) {
    let cp = s.charCodeAt(i);
    if (cp >= 0xd800 && cp < 0xdc00) (cp = s.codePointAt(i)!), i++;
    w += f.width(cp);
  }
  return (w * r.size) / 1000 + r.ls * n;
};

const tokens = (b: Box): Tok[] => {
  if (b.tok) return b.tok;
  const out: Tok[] = [];
  for (const r of b.runs!) {
    for (const m of r.t.matchAll(/\r?\n|[ \t]+|[^ \t\r\n]+?(?:-|(?=[ \t\r\n])|$)/g)) {
      const t = m[0];
      const k = t[0] === '\n' || t[0] === '\r' ? 2 : t[0] === ' ' || t[0] === '\t' ? 1 : 0;
      out.push({ r, t: k === 1 ? t.replace(/\t/g, ' ') : t, w: k === 2 ? 0 : textW(r, t), k });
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
    const f = r.f.face!;
    const lh = lineH(r);
    h = Math.max(h, lh);
    a = Math.max(a, (lh - (f.asc - f.desc) * r.size) / 2 + f.asc * r.size);
  }
  return { t, w, h, a, end };
};

/** Greedy line breaking at spaces and after hyphens; over-long words break anywhere. */
const wrap = (b: Box, max: number): Line[] => {
  const toks = tokens(b);
  const lines: Line[] = [];
  const first = b.runs![0];
  if (!first) return lines;
  let cur: Tok[] = [];
  let cw = 0;
  let sp: Tok[] = [];
  let sw = 0;
  const push = (end: boolean) => {
    lines.push(mkLine(cur, cw, end, first));
    cur = [];
    cw = 0;
    sp = [];
    sw = 0;
  };
  const word = (tk: Tok) => {
    if (cur.length && cw + sw + tk.w > max + 1e-6) push(false);
    else if (cur.length) cur.push(...sp), (cw += sw);
    sp = [];
    sw = 0;
    cur.push(tk);
    cw += tk.w;
  };
  for (const tk of toks) {
    if (tk.k === 2) push(true);
    else if (tk.k === 1) {
      if (cur.length) sp.push(tk), (sw += tk.w);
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
    } else word(tk);
  }
  if (cur.length || !lines.length || toks[toks.length - 1]?.k === 2) push(true);
  const ml = b.p.maxLines;
  return ml && lines.length > ml ? lines.slice(0, ml) : lines;
};

// intrinsic widths -----------------------------------------------------------

/** max-content width: the widest the box wants to be. */
export const maxContent = (b: Box): number => {
  if (b.mc !== undefined) return b.mc;
  const s = b.s;
  const P = sides(s, 'padding', 0);
  const B = borders(s);
  let w = len(s.width, 0);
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
        const kw = maxContent(k) + m[1] + m[3];
        c = row ? c + kw : Math.max(c, kw);
        n++;
      }
      if (row && n > 1) c += (len(s.columnGap, 0) || 0) * (n - 1);
    }
    w = c + P[1] + P[3] + B[1] + B[3];
  }
  return (b.mc = clamp(w, s, 'Width', 0));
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
  // absolutely positioned children, against the padding box
  if (b.c.some((c) => c.abs)) {
    const pw = W - B[1] - B[3];
    const phh = b.h - B[0] - B[2];
    for (const c of b.c) {
      if (!c.abs) continue;
      const cs = c.s;
      const l = len(cs.left, pw);
      const r = len(cs.right, pw);
      const t = len(cs.top, phh);
      const bt = len(cs.bottom, phh);
      const cw = explicitW(c, pw) ?? (l !== undefined && r !== undefined ? pw - l - r : Math.min(maxContent(c), pw));
      layout(c, cw, explicitH(c, phh) ?? (t !== undefined && bt !== undefined ? phh - t - bt : undefined), pw);
      c.x = B[3] + (l !== undefined ? l : r !== undefined ? pw - r - cw : P[3]);
      c.y = B[0] + (t !== undefined ? t : bt !== undefined ? phh - bt - c.h : P[0]);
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
  const M = kids.map((c) => sides(c.s, 'margin', iw));
  const al = (c: Box) => (c.s.alignSelf && c.s.alignSelf !== 'auto' ? c.s.alignSelf : ai);

  if (!row) {
    let y = 0;
    const widths: number[] = [];
    kids.forEach((c, i) => {
      const m = M[i];
      const a = al(c);
      const avail = iw - m[1] - m[3];
      const cw = explicitW(c, iw) ?? (a === 'stretch' && c.k !== 'img' ? avail : Math.min(maxContent(c), avail));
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
      c.x = ox + m[3] + (a === 'center' ? space / 2 : a === 'flex-end' ? space : 0);
      c.y = cy + m[0];
      cy = c.y + c.h + m[2] + gap + between;
      shift(c, iw, ih);
    });
    return y;
  }

  // row
  const size = kids.map((c) => len(c.s.flexBasis, iw) ?? explicitW(c, iw) ?? maxContent(c));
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
  const [lead, between] = JUSTIFY(jc, rest, n);
  let x = ox + lead;
  kids.forEach((c, i) => {
    const m = M[i];
    const a = al(c);
    const space = lineHt - m[0] - m[2] - c.h;
    c.x = x + m[3];
    c.y = oy + m[0] + (a === 'center' ? space / 2 : a === 'flex-end' ? space : 0);
    x = c.x + c.w + m[1] + gap + between;
    shift(c, iw, ih);
  });
  return lineHt;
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
