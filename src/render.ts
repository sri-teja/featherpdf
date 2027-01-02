// Pagination, drawing and document assembly. Drawing emits the shortest
// operators it can: colour and font are only set when they change, greys use
// the one-number operator, and all pages share one resource dictionary.

import type { Box, Ctx, Line, PageInfo, Tok } from './build.ts';
import type { Face } from './face.ts';
import { RTL } from './shape.ts';
import { emitImg, fit, type Img } from './image.ts';
import type { Env } from './core.ts';
import { borders, layout, restack, sides } from './layout.ts';
import { Writer } from './pdf.ts';
import { color, len, unit } from './style.ts';
import { all, latin1, num, pdfText, then, type P } from './util.ts';

const SIZES: Record<string, [number, number]> = {
  A3: [841.89, 1190.55], A4: [595.28, 841.89], A5: [419.53, 595.28], A6: [297.64, 419.53],
  LETTER: [612, 792], LEGAL: [612, 1008], TABLOID: [792, 1224], EXECUTIVE: [521.86, 756],
};

export const pageSize = (p: Record<string, any>): [number, number] => {
  const z = p.size ?? 'A4';
  let s: [number, number] =
    typeof z === 'string' ? SIZES[z.toUpperCase()] || SIZES.A4
    : Array.isArray(z) ? [z[0], z[1]]
    : typeof z === 'number' ? [z, z]
    : [z.width, z.height];
  // like react-pdf: sizes are taken as given; landscape swaps them
  if (p.orientation === 'landscape') s = [s[1], s[0]];
  return s;
};

// pagination -------------------------------------------------------------------

const isRow = (b: Box) => String(b.s.flexDirection || 'column').startsWith('row');

const continuation = (b: Box): Box => ({
  ...b, mc: undefined,
  s: { ...b.s, marginTop: 0, paddingTop: 0, borderTopWidth: 0, borderTopLeftRadius: 0, borderTopRightRadius: 0 },
});

/** Split a box so its first part ends at `avail` (measured from its top). */
const splitBox = (b: Box, avail: number, followed = false): [Box | null, Box | null] => {
  if (b.fixed || !b.wrap || b.k === 'img' || b.abs || b.s.height !== undefined) return [null, b];
  if (isRow(b) && b.c.length > 1 && (b.s.flexWrap !== 'wrap' || b.s.flexDirection === 'row-reverse')) {
    // Split stacked content independently in each column. Keep a blank
    // cell on either side of the break to preserve widths and vertical rules.
    if (b.c.some(c => c.abs || c.fixed || c.y >= avail ||
        (c.k !== 'view' && (c.k !== 'text' || c.runs?.some(r => r.t.trim()))))) return [null, b];
    const head: Box[] = [], tail: Box[] = [];
    let placed = false, pending = false, inset = false, moved = false;
    for (const c of b.c) {
      const room = avail - c.y;
      const empty = c.k === 'text' || c.c.every(k => k.k === 'text' && !k.runs?.some(r => r.t.trim()));
      // A stretched cell may overflow only because of its bottom inset.
      // Keep its content here and carry the closing edge onto the next page.
      const insetOnly = followed && !empty && c.wrap && c.s.height === undefined && c.h > room &&
        c.c.every(k => k.y + k.h <= room + 1e-6) &&
        c.h - room <= sides(c.s, 'padding', c.w)[2] + borders(c.s)[2] + 1e-6;
      const [first, rest] = empty ? [null, null] : c.h <= room + 1e-6 ? [c, null]
        : insetOnly ? [c, continuation({ ...c, c: [] })] : splitBox(c, room);
      if (first) placed = true;
      if (insetOnly) inset = true;
      if (rest && !first) moved = true;
      if (rest) pending = true;
      // The final drawing pass lays out each page again from styles. Keep
      // the fragment height even when the remaining content is short.
      head.push({ ...(first || c), h: room, c: first?.c || [],
        s: { ...c.s, height: room, borderBottomWidth: 0, paddingBottom: 0 } });
      tail.push(rest || continuation({ ...c, c: [] }));
    }
    // Do not leave one column behind on its missing bottom edge when another moves.
    if (inset && moved) return [null, b];
    // Nothing pending means only the row's own bottom edge overflows.
    if (!placed || (!pending && !followed)) return [null, b];
    return [
      { ...b, h: avail, s: { ...b.s, height: avail, borderBottomWidth: 0 }, c: head },
      continuation({ ...b, c: tail }),
    ];
  }
  const P = sides(b.s, 'padding', 0);
  const B = borders(b.s);
  if (b.k === 'text') {
    const lines = b.lines!;
    let room = avail - P[0] - B[0] - P[2] - B[2];
    let k = 0;
    while (k < lines.length && room >= lines[k].h - 1e-6) room -= lines[k++].h;
    const orphans = b.p.orphans ?? 2;
    const widows = b.p.widows ?? 2;
    if (lines.length - k < widows) k = lines.length - widows;
    if (k < orphans || k <= 0) return [null, avail > 0 ? continuation(b) : b];
    return [frag(b, lines.slice(0, k)), frag(b, lines.slice(k))];
  }
  // Intermediate fragments have no bottom edge. Reserve it only if all
  // children would fit and the final padding or border would overflow.
  let [head, tail] = splitKids(b.c, avail, isRow(b), followed);
  if (!tail.length && P[2] + B[2] > 0) {
    // With more content to come, only the empty bottom edge moves on.
    if (followed && head.some(c => !c.abs && !c.fixed)) return [
      { ...b, h: avail, s: { ...b.s, marginBottom: 0, paddingBottom: 0, borderBottomWidth: 0 } },
      continuation({ ...b, c: [] }),
    ];
    [head, tail] = splitKids(b.c, avail - P[2] - B[2], isRow(b), followed);
  }
  if (!head.length) return [null, avail > 0 ? continuation({ ...b, c: tail }) : b];
  if (!head.some(c => !c.abs && !c.fixed)) return [null, b];
  if (!tail.length) return [{ ...b, c: head }, null];
  // A fixed rule following the rows closes every fragment at its last
  // visible row. Keep the original in the tail for the final page.
  let end = head[head.length - 1].y + head[head.length - 1].h;
  const rules: Box[] = [];
  for (const c of tail) {
    if (!c.fixed || c.abs || c.k !== 'view' || c.c.length || !c.s.borderBottomWidth) continue;
    rules.push({ ...c, y: end });
    end += c.h;
  }
  tail.unshift(...head.filter(c => c.fixed && !c.abs));
  head.push(...rules);
  // Only the outside edges of a split box retain spacing and borders.
  return [
    { ...b, h: avail, c: head, s: { ...b.s, marginBottom: 0, paddingBottom: 0, borderBottomWidth: 0 } },
    continuation({ ...b, c: tail.filter(c => !c.abs) }),
  ];
};

const frag = (b: Box, lines: Line[]): Box => ({ ...b, lines, pre: true });

/** Children that fit above `limit` (in the parent's coordinates), and the rest. */
const splitKids = (kids: Box[], limit: number, wrapped = false, followed = false): [Box[], Box[]] => {
  let placed = false;
  for (let i = 0; i < kids.length; i++) {
    const c = kids[i];
    if (c.abs) continue;
    // Keep adjacent cells on the same flex line together. A full-width
    // child on a line of its own can still split recursively.
    if (wrapped && c.flexLine !== undefined) {
      let end = i + 1;
      while (end < kids.length && kids[end].flexLine === c.flexLine) end++;
      if (end > i + 1) {
        if (kids.slice(i, end).some(cell => cell.y + cell.h > limit + 1e-6 || (cell.brk && placed)))
          return [kids.slice(0, i), kids.slice(i)];
        placed = true;
        i = end - 1;
        continue;
      }
    }
    if (c.brk && placed) return [kids.slice(0, i), kids.slice(i)];
    if (c.y + c.h > limit + 1e-6) {
      const head = kids.slice(0, i);
      const rest = kids.slice(i + 1).filter((k) => !k.abs);
      const [h, t] = splitBox(c, limit - c.y, followed || rest.some(k => !k.fixed));
      if (h) head.push(h);
      return [head, t ? [t, ...rest] : h ? rest : [c, ...rest]];
    }
    // Repeated blocks do not count: a break right after them is already at the top.
    if (!c.fixed) placed = true;
  }
  return [kids, []];
};

/** Repeated blocks inside `b` that take up room on the page. */
const repeated = (b: Box): Box[] =>
  b.fixed || b.k !== 'view' ? [] : b.c.flatMap((c) => (c.abs ? [] : c.fixed ? [c] : repeated(c)));

/** `b` without the blocks in `drop`, ready to be laid out again. */
const without = (b: Box, drop: Set<Box>): Box =>
  b.c.length ? { ...b, mc: undefined, c: b.c.filter((c) => !drop.has(c)).map((c) => (c.fixed ? c : without(c, drop))) } : b;

/** The part of `b` before its first content: only repeated blocks. */
const lead = (b: Box): Box => {
  const c: Box[] = [];
  for (const k of b.c) {
    if (k.fixed && !k.abs) c.push(k);
    else if (!k.abs) {
      if (repeated(k).length) c.push(lead(k));
      break;
    }
  }
  return { ...b, mc: undefined, c, s: { ...b.s, marginBottom: 0, paddingBottom: 0, borderBottomWidth: 0 } };
};

/** Split off the first content of a box that fits on no page, so that only this piece overflows. */
const force = (b: Box): [Box, Box | null] => {
  const i = b.c.findIndex((c) => !c.abs && !c.fixed);
  if (i < 0 || b.k !== 'view' || b.fixed || !b.wrap || isRow(b) || b.s.height !== undefined) return [b, null];
  const [h, t] = force(b.c[i]);
  const rest = b.c.slice(i + 1).filter((c) => !c.abs);
  if (!t && !rest.some((c) => !c.fixed)) return [b, null];
  const top = b.c.slice(0, i);
  return [
    { ...b, mc: undefined, c: [...top, h], s: { ...b.s, marginBottom: 0, paddingBottom: 0, borderBottomWidth: 0 } },
    continuation({ ...b, c: [...top.filter((c) => !c.abs), ...(t ? [t] : []), ...rest] }),
  ];
};

/** One page element to one or more page boxes. */
const paginate = (page: Box, W: number, H: number): Box[] => {
  if (!page.wrap) return [page];
  const before: Box[] = [];
  const after: Box[] = [];
  const pinned: Box[] = [];
  let rest: Box[] = [];
  // Only trailing fixed blocks are footers. Keep intermediate fixed blocks
  // in source order on their first page, then repeat them above later content.
  let lastBody = page.c.length - 1;
  while (lastBody >= 0 && (page.c[lastBody].fixed || page.c[lastBody].abs)) lastBody--;
  page.c.forEach((c, i) => {
    if (c.fixed && c.abs) pinned.push(c);
    else if (c.fixed && !rest.length) before.push(c);
    else if (c.fixed && i > lastBody) after.push(c);
    else rest.push(c);
  });
  const P = sides(page.s, 'padding', W);
  const B = borders(page.s);
  const bottom = H - P[2] - B[2];
  const out: Box[] = [];
  // Children are laid out once. Later pages only move them up, except a
  // piece split off at the break, which is new and gets its own layout.
  let laid = false;
  let fresh: Box | undefined;
  const shown = new Set<Box>();
  for (let guard = 0; guard < 10000; guard++) {
    const pg: Box = { ...page, c: [...before, ...rest, ...after] };
    if (laid && fresh) layout(fresh, fresh.w, undefined, W - P[1] - P[3] - B[1] - B[3]);
    if (!laid || restack(pg, W) === undefined) layout(pg, W), (laid = true);
    let afterH = 0;
    for (const a of after) afterH += a.h + (len(a.s.marginTop, W) || 0) + (len(a.s.marginBottom, W) || 0);
    const kids = pg.c.slice(0, before.length + rest.length);
    let [head, tail] = splitKids(kids, bottom - afterH);
    if (rest.length && head.length <= before.length) {
      // Repeated blocks may leave no room for the content. Print each one
      // once, then stop repeating the tallest if that lets the content fit.
      const first = rest[0];
      const inner = repeated(first);
      const all = [...before, ...after, ...inner];
      if (all.length) {
        const width = W - P[1] - P[3] - B[1] - B[3];
        const room = bottom - P[0] - B[0];
        const bare = inner.length ? without(first, new Set(inner)) : first;
        if (inner.length) layout(bare, first.w, undefined, width);
        if (first.fixed || bare.h <= room + 1e-6 || splitBox(bare, room, true)[0]) {
          const unseen = inner.some((c) => !shown.has(c));
          if (!out.length || unseen) {
            const top = unseen ? [...before, lead(first)] : before;
            out.push({ ...page, c: [...top, ...after, ...pinned] });
            for (const c of inner) shown.add(c);
          }
          const tallest = all.reduce((a, c) => (c.h > a.h ? c : a));
          for (const list of [before, after]) if (list.includes(tallest)) list.splice(list.indexOf(tallest), 1);
          fresh = undefined;
          if (inner.length) rest = [(fresh = without(first, new Set([tallest]))), ...rest.slice(1)];
          continue;
        }
      }
      // nothing fits: place the first piece anyway (it overflows) to make progress
      const [h, t] = force(first);
      head = [...before, h];
      tail = [...(t ? [t] : []), ...rest.slice(1)];
    }
    out.push({ ...page, c: [...head, ...after, ...pinned] });
    if (!tail.length) break;
    fresh = kids.includes(tail[0]) ? undefined : tail[0];
    for (const c of head) for (const k of repeated(c)) shown.add(k);
    for (const c of head.slice(before.length)) if (c.fixed) before.push(c);
    rest = tail;
  }
  return out;
};

// drawing --------------------------------------------------------------------

interface Res {
  fonts: Map<Face, string>;
  imgs: Map<Img, string>;
  gs: Map<number, string>;
  /** largest size each image is drawn at, in points */
  size: Map<Img, [number, number]>;
}

/** A run of text as the preview draws it: plain text at a baseline, in PDF coordinates. */
export interface TextItem { x: number; y: number; w: number; t: string; f: Face; size: number; ls: number; c: number[]; /** last on its line */ e?: boolean; /** a space follows in reading order */ a?: boolean }
/** A link area, top-left origin. */
export interface LinkArea { href: string; x: number; y: number; w: number; h: number }

/** One page for the preview: PDF graphics operators, with text items in drawing order. */
export interface SketchPage { W: number; H: number; ops: (string | TextItem)[]; links: LinkArea[] }
export interface Sketch { pages: SketchPage[]; imgs: Map<string, Img>; gs: Map<string, number>; meta?: Meta }

class Canvas {
  s = '';
  /** set when recording for the preview */
  rec?: (string | TextItem)[];
  links: LinkArea[] = [];
  fill = '';
  stroke = '';
  lw = -1;
  dash = '';
  /** text state: inside BT..ET, current font and size (Tf) and character spacing (Tc), which persist across text objects */
  bt = false;
  tf = '';
  tc = 0;
  /** where the last Td moved to, inside the open text object */
  tx = 0;
  ty = 0;
  stack: [string, string, number, string, string, number][] = [];
  annots: string[] = [];
  H: number;
  r: Res;
  constructor(H: number, r: Res) {
    this.H = H;
    this.r = r;
  }

  /** close an open text object: paths, clips, images and q/Q aren't allowed inside one */
  et() {
    if (this.bt) (this.s += 'ET\n'), (this.bt = false);
  }
  q() {
    this.et();
    this.stack.push([this.fill, this.stroke, this.lw, this.dash, this.tf, this.tc]);
    this.s += 'q\n';
  }
  Q() {
    this.et();
    [this.fill, this.stroke, this.lw, this.dash, this.tf, this.tc] = this.stack.pop()!;
    this.s += 'Q\n';
  }
  col(c: number[], stroke: boolean) {
    const v = c[0] === c[1] && c[1] === c[2] ? num(c[0]) + (stroke ? ' G' : ' g') : `${num(c[0])} ${num(c[1])} ${num(c[2])} ${stroke ? 'RG' : 'rg'}`;
    if (stroke ? v === this.stroke : v === this.fill) return;
    stroke ? (this.stroke = v) : (this.fill = v);
    this.s += v + '\n';
  }
  line(w: number, style = 'solid') {
    if (w !== this.lw) (this.lw = w), (this.s += num(w) + ' w\n');
    const d = style === 'dashed' ? `[${num(w * 3)}] 0 d` : style === 'dotted' ? `[${num(w)}] 0 d` : '[] 0 d';
    if (d !== this.dash) (this.dash = d), (this.s += d + '\n');
  }
  /** rectangle (y down, top-left origin), with optional corner radii */
  rect(x: number, y: number, w: number, h: number, r?: number[]) {
    this.et();
    const Y = this.H - y - h;
    if (!r || !(r[0] || r[1] || r[2] || r[3])) {
      this.s += `${num(x)} ${num(Y)} ${num(w)} ${num(h)} re\n`;
      return;
    }
    const m = Math.min(w, h) / 2;
    const [tl, tr, br, bl] = r.map((v) => Math.min(v, m));
    const k = 0.4477; // 1 - 0.5523: control point inset for a quarter circle
    const T = Y + h;
    const R = x + w;
    this.s +=
      `${num(x + tl)} ${num(T)} m ${num(R - tr)} ${num(T)} l ` +
      (tr ? `${num(R - tr * k)} ${num(T)} ${num(R)} ${num(T - tr * k)} ${num(R)} ${num(T - tr)} c ` : '') +
      `${num(R)} ${num(Y + br)} l ` +
      (br ? `${num(R)} ${num(Y + br * k)} ${num(R - br * k)} ${num(Y)} ${num(R - br)} ${num(Y)} c ` : '') +
      `${num(x + bl)} ${num(Y)} l ` +
      (bl ? `${num(x + bl * k)} ${num(Y)} ${num(x)} ${num(Y + bl * k)} ${num(x)} ${num(Y + bl)} c ` : '') +
      `${num(x)} ${num(T - tl)} l ` +
      (tl ? `${num(x)} ${num(T - tl * k)} ${num(x + tl * k)} ${num(T)} ${num(x + tl)} ${num(T)} c ` : '') +
      'h\n';
  }
  link(href: string, x: number, y: number, w: number, h: number) {
    if (this.rec) return void this.links.push({ href, x, y, w, h });
    const Y = this.H - y;
    this.annots.push(`<</Type/Annot/Subtype/Link/Rect[${num(x)} ${num(Y - h)} ${num(x + w)} ${num(Y)}]/Border[0 0 0]/A<</S/URI/URI${pdfText(href)}>>>>`);
  }
  /** record a text item for the preview, keeping its place among the graphics */
  mark(t: TextItem) {
    this.rec!.push(this.s, t);
    this.s = '';
  }
  font(f: Face): string {
    let n = this.r.fonts.get(f);
    if (!n) this.r.fonts.set(f, (n = 'F' + (this.r.fonts.size + 1)));
    return n;
  }
}

const NO_RADII = [0, 0, 0, 0];
const radii = (s: Record<string, any>, w: number): number[] => {
  const a = s.borderTopLeftRadius, b = s.borderTopRightRadius, c = s.borderBottomRightRadius, d = s.borderBottomLeftRadius;
  return a === undefined && b === undefined && c === undefined && d === undefined ? NO_RADII : [len(a, w) || 0, len(b, w) || 0, len(c, w) || 0, len(d, w) || 0];
};

const draw = (cv: Canvas, b: Box, ox: number, oy: number, edges?: (() => void)[]) => {
  const s = b.s;
  const x = ox + b.x;
  const y = oy + b.y;
  const op = typeof s.opacity === 'number' && s.opacity < 1 ? s.opacity : 1;
  const clip = s.overflow === 'hidden';
  const wrapQ = op < 1 || clip;
  if (wrapQ) cv.q();
  if (op < 1) {
    let g = cv.r.gs.get(op);
    if (!g) cv.r.gs.set(op, (g = 'G' + (cv.r.gs.size + 1)));
    cv.s += `/${g} gs\n`;
  }
  const R = radii(s, b.w);
  const bg = color(s.backgroundColor);
  if (bg) {
    cv.col(bg, false);
    cv.rect(x, y, b.w, b.h, R);
    cv.s += 'f\n';
  }
  const B = borders(s);
  if (B[0] || B[1] || B[2] || B[3]) {
    const C = [s.borderTopColor || 'black', s.borderRightColor || 'black', s.borderBottomColor || 'black', s.borderLeftColor || 'black'];
    const S = [s.borderTopStyle || 'solid', s.borderRightStyle || 'solid', s.borderBottomStyle || 'solid', s.borderLeftStyle || 'solid'];
    const same = B[0] === B[1] && B[1] === B[2] && B[2] === B[3] && C[0] === C[1] && C[1] === C[2] && C[2] === C[3] && S[0] === S[1] && S[1] === S[2] && S[2] === S[3];
    if (same) {
      const c = color(C[0]);
      if (c) {
        cv.et();
        cv.col(c, true);
        cv.line(B[0], S[0]);
        const h = B[0] / 2;
        cv.rect(x + h, y + h, b.w - B[0], b.h - B[0], R === NO_RADII ? R : R.map((r) => Math.max(0, r - h)));
        cv.s += 'S\n';
      }
    } else {
      // Clip individual edges to the rounded outline, preserving absent sides.
      const rounded = R.some(r => r > 0);
      if (rounded) {
        cv.q();
        cv.rect(x, y, b.w, b.h, R);
        cv.s += 'W n\n';
      }
      const Y = (v: number) => num(cv.H - v);
      const seg = (i: number, x1: number, y1: number, x2: number, y2: number) => {
        const c = color(C[i]);
        if (!B[i] || !c) return;
        if (S[i] === 'solid' && i % 2) {
          cv.col(c, false);
          cv.rect(x1 - B[i] / 2, y1, B[i], y2 - y1);
          cv.s += 'f\n';
          return;
        }
        cv.et();
        cv.col(c, true);
        cv.line(B[i], S[i]);
        cv.s += `${num(x1)} ${Y(y1)} m ${num(x2)} ${Y(y2)} l S\n`;
      };
      seg(0, x, y + B[0] / 2, x + b.w, y + B[0] / 2);
      seg(1, x + b.w - B[1] / 2, y, x + b.w - B[1] / 2, y + b.h);
      if (B[2]) {
        const bottom = () => seg(2, x, y + b.h - B[2] / 2, x + b.w, y + b.h - B[2] / 2);
        // Adjacent opaque fills can cover a subpixel rule when the PDF is
        // rasterized. Paint shared edges after the neighboring backgrounds.
        if (edges && B[2] <= 1 && !rounded && !wrapQ && !b.abs) edges.push(bottom);
        else bottom();
      }
      seg(3, x + B[3] / 2, y, x + B[3] / 2, y + b.h);
      if (rounded) cv.Q();
    }
  }
  if (clip) {
    cv.rect(x + B[3], y + B[0], b.w - B[1] - B[3], b.h - B[0] - B[2], R);
    cv.s += 'W n\n';
  }
  const P = sides(s, 'padding', b.w);
  const cx = x + P[3] + B[3];
  const cy = y + P[0] + B[0];
  const iw = b.w - P[1] - P[3] - B[1] - B[3];
  const ih = b.h - P[0] - P[2] - B[0] - B[2];
  if (b.k === 'text') text(cv, b, cx, cy, iw);
  else if (b.k === 'img' && b.ir!.img) image(cv, b, b.ir!.img, cx, cy, iw, ih);
  if (b.c.length) {
    const rules: (() => void)[] = [];
    for (const c of b.c) {
      const flush = edges && !wrapQ && !b.abs && Math.abs(c.y + c.h - b.h) < 0.01;
      draw(cv, c, x, y, flush ? edges : rules);
    }
    for (const paint of rules) paint();
  }
  if (b.href && b.k !== 'text') cv.link(b.href, x, y, b.w, b.h);
  if (wrapQ) cv.Q();
};

// The unit square turned the way each EXIF orientation (1-8) asks for.
const TURN = [
  [1, 0, 0, 1, 0, 0], [-1, 0, 0, 1, 1, 0], [-1, 0, 0, -1, 1, 1], [1, 0, 0, -1, 0, 1],
  [0, -1, -1, 0, 1, 1], [0, -1, 1, 0, 0, 1], [0, 1, 1, 0, 0, 0], [0, 1, -1, 0, 1, 0],
];

const image = (cv: Canvas, b: Box, img: Img, x: number, y: number, w: number, h: number) => {
  let n = cv.r.imgs.get(img);
  if (!n) cv.r.imgs.set(img, (n = 'I' + (cv.r.imgs.size + 1)));
  const was = cv.r.size.get(img);
  const fit = b.s.objectFit || 'fill';
  let dw = w;
  let dh = h;
  if (fit !== 'fill') {
    const sc = fit === 'cover' ? Math.max(w / img.w, h / img.h) : fit === 'none' ? 1 : Math.min(w / img.w, h / img.h, fit === 'scale-down' ? 1 : Infinity);
    dw = img.w * sc;
    dh = img.h * sc;
  }
  cv.r.size.set(img, [Math.max(dw, was?.[0] || 0), Math.max(dh, was?.[1] || 0)]);
  let [px, py] = String(b.s.objectPosition ?? '').trim().split(/\s+/);
  if (px === 'top' || px === 'bottom' || py === 'left' || py === 'right') [px, py] = [py, px];
  const offset = (pos: string, space: number) =>
    pos === 'left' || pos === 'top' ? 0 : pos === 'right' || pos === 'bottom' ? space :
    !pos || pos === 'center' ? space / 2 : len(unit(pos), space) ?? space / 2;
  const dx = x + offset(b.s.objectPositionX ?? px, w - dw);
  const dy = y + offset(b.s.objectPositionY ?? py, h - dh);
  cv.q();
  if (dw > w + 0.01 || dh > h + 0.01) cv.rect(x, y, w, h), (cv.s += 'W n\n');
  const t = TURN[(img.o || 1) - 1];
  cv.s += `${num(t[0] * dw)} ${num(t[1] * dh)} ${num(t[2] * dw)} ${num(t[3] * dh)} ${num(dx + t[4] * dw)} ${num(cv.H - dy - dh + t[5] * dh)} cm /${n} Do\n`;
  cv.Q();
};

// Right-to-left: a simple bidi pass per line. Words keep their own glyph
// order (HarfBuzz returns RTL words in visual order); runs of RTL words are
// reversed; numbers and Latin inside Arabic text stay left-to-right.
const STRONG_L = /[A-Za-z\u00c0-\u024f\u0370-\u03ff\u0400-\u04ff\u0900-\u0dff]/;
const paraRTL = (b: Box): boolean => {
  for (const r of b.runs!) for (const ch of r.t) {
    if (RTL.test(ch)) return true;
    if (STRONG_L.test(ch)) return false;
  }
  return false;
};
const visual = (toks: Tok[], rtl: boolean): Tok[] => {
  const d = toks.map((t) => (RTL.test(t.t) ? 1 : t.k === 0 && /[\p{L}\p{N}]/u.test(t.t) ? 0 : -1));
  // neutrals take the direction around them when both sides agree, else the paragraph's
  for (let i = 0; i < d.length; i++) {
    if (d[i] !== -1) continue;
    let a = i - 1;
    while (a >= 0 && d[a] === -1) a--;
    let z = i + 1;
    while (z < d.length && d[z] === -1) z++;
    const l = a >= 0 ? d[a] : rtl ? 1 : 0;
    const n = z < d.length ? d[z] : rtl ? 1 : 0;
    d[i] = l === n ? l : rtl ? 1 : 0;
  }
  const groups: Tok[][] = [];
  for (let i = 0; i < toks.length; i++) {
    if (i && d[i] === d[i - 1]) groups[groups.length - 1].push(toks[i]);
    else groups.push([toks[i]]);
    if (d[i] === 1 && (i + 1 === toks.length || d[i + 1] !== 1)) groups[groups.length - 1].reverse();
  }
  if (rtl) groups.reverse();
  return groups.flat();
};

const text = (cv: Canvas, b: Box, x0: number, y0: number, iw: number) => {
  const align = b.inh.textAlign || 'left';
  let y = y0;
  const deco: string[] = [];
  // right-to-left handling only for text that has any
  let any = false;
  for (const ru of b.runs!) if (RTL.test(ru.t)) { any = true; break; }
  const rtlPara = any && paraRTL(b);
  const L: [number, TextItem | null][] = [];
  for (const line of b.lines!) {
    L.length = 0;
    const bidi = any && line.t.some((t) => RTL.test(t.t));
    const toks = bidi ? visual(line.t, rtlPara) : line.t;
    let spaces = 0;
    if (align === 'justify' && !line.end) for (const t of toks) if (t.k === 1) spaces++;
    const extra = spaces ? (iw - line.w) / spaces : 0;
    let x = x0 + (align === 'right' ? iw - line.w : align === 'center' ? (iw - line.w) / 2 : 0);
    const base = cv.H - (y + line.a);
    let i = 0;
    while (i < toks.length) {
      // a segment: consecutive tokens of one run (split at spaces when justifying)
      const r = toks[i].r;
      let t = '';
      let w = 0;
      let j = i;
      for (; j < toks.length && toks[j].r === r && !(bidi && j > i && (toks[j].k === 0 || toks[j - 1].k === 0)); j++) {
        if (extra && toks[j].k === 1) {
          if (j > i) break;
          w += toks[j].w + extra;
          j++;
          break;
        }
        t += toks[j].t;
        w += toks[j].w;
      }
      if (t) {
        const f = r.f.face!;
        // spaces alone draw nothing: only their width, underline and link count
        if (cv.rec) {
          // kept per line in reading order (copy follows it), spaces as gaps
          L.push([line.t.indexOf(toks[i]), t.trim() ? { x, y: base, w, t, f, size: r.size, ls: r.ls, c: r.c || [0, 0, 0, 0] } : null]);
        } else if (t.trim()) {
          // consecutive text shares one text object; font, spacing and colour are set only when they change
          if (!cv.bt) (cv.s += 'BT\n'), (cv.bt = true), (cv.tx = cv.ty = 0);
          const fn = `/${cv.font(f)} ${num(r.size)} Tf\n`;
          if (fn !== cv.tf) (cv.s += fn), (cv.tf = fn);
          if (r.ls !== cv.tc) (cv.s += num(r.ls) + ' Tc\n'), (cv.tc = r.ls);
          if (r.c) cv.col(r.c, false);
          // moves are relative: step by what was written (rounded) so rounding never adds up
          const dx = Math.round((x - cv.tx) * 100) / 100;
          const dy = Math.round((base - cv.ty) * 100) / 100;
          cv.s += `${num(dx)} ${num(dy)} Td ${f.show(t, r.size)}\n`;
          cv.tx += dx;
          cv.ty += dy;
        }
        if ((r.u || r.st) && r.dc) {
          const th = Math.max(0.5, r.size * 0.05);
          const dy = r.u ? -r.size * 0.12 : r.size * 0.28;
          const c = r.dc;
          deco.push(`${num(c[0])} ${num(c[1])} ${num(c[2])} RG ${num(th)} w ${num(x)} ${num(base + dy)} m ${num(x + w)} ${num(base + dy)} l S`);
        }
        if (r.href || b.href) cv.link((r.href || b.href)!, x, y, w, line.h);
      }
      x += w;
      i = j;
    }
    y += line.h;
    if (L.length) {
      L.sort((p, q) => p[0] - q[0]);
      let prev: TextItem | undefined;
      for (const [, it] of L) {
        if (!it) {
          if (prev) prev.a = true;
          continue;
        }
        cv.mark((prev = it));
      }
      if (prev) (prev.a = false), (prev.e = true);
    }
  }
  if (deco.length) {
    cv.q();
    cv.s += deco.join('\n') + '\n';
    cv.Q();
  }
};

// document -------------------------------------------------------------------

const rebuild = (ctx: Ctx, b: Box, info: PageInfo) => {
  for (const c of b.c) {
    if (c.p.render) c.k === 'text' ? ctx.text(c, info) : ctx.kids(c, c.p.render(info), info);
    rebuild(ctx, c, info);
  }
};

/** Paginate, lay out and draw every page, calling `done` with each page's canvas. */
const eachPage = (ctx: Ctx, pages: Box[], res: Res, rec: boolean, done: (cv: Canvas, W: number, H: number) => void) => {
  const docs: [Box, number, number, Box[]][] = pages.map((p) => {
    const [W, H] = pageSize(p.p);
    return [p, W, H, paginate(p, W, H)];
  });
  const total = docs.reduce((n, a) => n + a[3].length, 0);
  let n = 0;
  for (const [tpl, W, H, frags] of docs) {
    ctx.pageWidth = W;
    frags.forEach((pg, sub) => {
      const info: PageInfo = { pageNumber: ++n, totalPages: total, subPageNumber: sub + 1, subPageTotalPages: frags.length };
      // fixed elements are rebuilt per page so page-number render props are fresh
      pg = { ...pg, c: pg.c.map((c) => (c.fixed ? ctx.box(c.t, c.p, tpl.inh, info) || c : c)) };
      rebuild(ctx, pg, info);
      layout(pg, W, H);
      const cv = new Canvas(H, res);
      if (rec) cv.rec = [];
      draw(cv, pg, 0, 0);
      cv.et();
      done(cv, W, H);
    });
  }
};

/** The document as drawing steps for an on-screen preview. */
export const record = (ctx: Ctx, pages: Box[]): Sketch => {
  const res: Res = { fonts: new Map(), imgs: new Map(), gs: new Map(), size: new Map() };
  const out: SketchPage[] = [];
  eachPage(ctx, pages, res, true, (cv, W, H) => {
    cv.rec!.push(cv.s);
    out.push({ W, H, ops: cv.rec!, links: cv.links });
  });
  const inv = <K, V>(m: Map<K, V>) => new Map([...m].map(([k, v]) => [v, k]));
  return { pages: out, imgs: inv(res.imgs) as Map<string, Img>, gs: inv(res.gs) as Map<string, number> };
};

export interface Meta {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  language?: string;
}

export const write = (ctx: Ctx, meta: Meta, pages: Box[], env: Env, dpi: number | false, q: number): P<{ w: Writer; root: number; info: number }> => {
  const w = new Writer();
  const pagesId = w.ref();
  const res: Res = { fonts: new Map(), imgs: new Map(), gs: new Map(), size: new Map() };
  const kids: number[] = [];
  const first = pages[0] ? pageSize(pages[0].p) : [595.28, 841.89];
  const [W0, H0] = first;
  eachPage(ctx, pages, res, false, (cv, W, H) => {
      const content = w.stream('', latin1(cv.s));
      const annots = cv.annots.map((a) => w.put(a) + ' 0 R').join(' ');
      const box = W !== W0 || H !== H0 ? `/MediaBox[0 0 ${num(W)} ${num(H)}]` : '';
      kids.push(w.put(`<</Type/Page/Parent ${pagesId} 0 R${box}/Contents ${content} 0 R${annots ? `/Annots[${annots}]` : ''}>>`));
  });
  const dict = (m: Map<any, string>, f: (k: any, name: string) => number) => {
    let s = '';
    for (const [k, name] of m) s += `/${name} ${f(k, name)} 0 R`;
    return s;
  };
  let tag = 0;
  const fonts = dict(res.fonts, (f: Face) => f.emit(w, 'FEATH' + String.fromCharCode(65 + (tag++ % 26))));
  const list = [...res.imgs.keys()];
  return then(all(list.map((i) => (dpi ? fit(i, ...res.size.get(i)!, dpi, q, env, env.shrink) : i))), (fitted) => {
  const imgs = dict(res.imgs, (i: Img) => emitImg(w, fitted[list.indexOf(i)]));
  const gs = dict(res.gs, (o: number) => w.put(`<</ca ${num(o)}/CA ${num(o)}>>`));
  const r = (fonts ? `/Font<<${fonts}>>` : '') + (imgs ? `/XObject<<${imgs}>>` : '') + (gs ? `/ExtGState<<${gs}>>` : '');
  w.put(`<</Type/Pages/Kids[${kids.map((k) => k + ' 0 R').join(' ')}]/Count ${kids.length}/MediaBox[0 0 ${num(W0)} ${num(H0)}]/Resources<<${r}>>>>`, pagesId);
  let info = '';
  for (const [k, v] of [['Title', meta.title], ['Author', meta.author], ['Subject', meta.subject], ['Keywords', meta.keywords], ['Creator', meta.creator], ['Producer', meta.producer]])
    if (v) info += `/${k}${pdfText(v)}`;
  // The language is an object of its own: in an encrypted file the catalog is written outside the
  // encrypted object stream and may not hold a string.
  const root = w.put(
    `<</Type/Catalog/Pages ${pagesId} 0 R${meta.title ? '/ViewerPreferences<</DisplayDocTitle true>>' : ''}${meta.language ? '/Lang ' + w.put(pdfText(meta.language)) + ' 0 R' : ''}>>`,
  );
  return { w, root, info: info ? w.put(`<<${info}>>`) : 0 };
  });
};
