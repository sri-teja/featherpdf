// Styles: react-pdf's names and units, expanded to longhands once per node.

export type Style = Record<string, any>;
export type Len = number | { p: number } | undefined;

const UNITS: Record<string, number> = { pt: 1, px: 1, in: 72, mm: 72 / 25.4, cm: 72 / 2.54 };

export const unit = (v: unknown): Len => {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return undefined;
  const m = /^(-?[\d.]+)(%|pt|px|in|mm|cm)?$/.exec(v.trim());
  if (!m) return undefined;
  const n = parseFloat(m[1]);
  return m[2] === '%' ? { p: n / 100 } : n * (UNITS[m[2]] || 1);
};

export const len = (v: Len, ref: number): number | undefined =>
  v === undefined ? undefined : typeof v === 'number' ? v : v.p * ref;

const SIDES = ['Top', 'Right', 'Bottom', 'Left'];

const box = (v: unknown): unknown[] => {
  const p = typeof v === 'string' ? v.trim().split(/\s+/) : [v];
  return p.length === 1 ? [p[0], p[0], p[0], p[0]] : p.length === 2 ? [p[0], p[1], p[0], p[1]] : p.length === 3 ? [p[0], p[1], p[2], p[1]] : p;
};

const border = (v: unknown): [unknown, string, string] => {
  if (typeof v === 'number') return [v, 'solid', 'black'];
  let w: unknown = 0;
  let s = 'solid';
  let c = 'black';
  for (const t of String(v).trim().split(/\s+(?![^(]*\))/)) {
    if (/^(solid|dashed|dotted)$/.test(t)) s = t;
    else if (unit(t) !== undefined) w = t;
    else c = t;
  }
  return [w, s, c];
};

const set = (o: Style, k: string, v: unknown) => {
  if (k === 'marginHorizontal' || k === 'marginLeft') o.autoLeft = v === 'auto';
  if (k === 'marginHorizontal' || k === 'marginRight') o.autoRight = v === 'auto';
  switch (k) {
    case 'margin':
    case 'padding':
      box(v).forEach((x, i) => (o[k + SIDES[i]] = unit(x)));
      return;
    case 'marginHorizontal':
    case 'paddingHorizontal':
      o[k.slice(0, -10) + 'Left'] = o[k.slice(0, -10) + 'Right'] = unit(v);
      return;
    case 'marginVertical':
    case 'paddingVertical':
      o[k.slice(0, -8) + 'Top'] = o[k.slice(0, -8) + 'Bottom'] = unit(v);
      return;
    case 'border':
    case 'borderTop':
    case 'borderRight':
    case 'borderBottom':
    case 'borderLeft': {
      const [w, s, c] = border(v);
      for (const side of k === 'border' ? SIDES : [k.slice(6)]) {
        o['border' + side + 'Width'] = unit(w);
        o['border' + side + 'Style'] = s;
        o['border' + side + 'Color'] = c;
      }
      return;
    }
    case 'borderWidth':
    case 'borderColor':
    case 'borderStyle':
      box(v).forEach((x, i) => (o['border' + SIDES[i] + k.slice(6)] = k === 'borderWidth' ? unit(x) : x));
      return;
    case 'borderRadius':
      for (const c of ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft']) o['border' + c + 'Radius'] = unit(v);
      return;
    case 'flex':
      if (typeof v === 'number') (o.flexGrow = v), (o.flexShrink = 1), (o.flexBasis = 0);
      else {
        const [g, s, b] = String(v).split(/\s+/);
        o.flexGrow = +g || 0;
        o.flexShrink = s === undefined ? 1 : +s;
        o.flexBasis = b === undefined || b === 'auto' ? undefined : unit(b);
      }
      return;
    case 'gap':
      o.rowGap = o.columnGap = unit(v);
      return;
    case 'width': case 'height': case 'minWidth': case 'maxWidth': case 'minHeight': case 'maxHeight':
    case 'flexBasis': case 'top': case 'right': case 'bottom': case 'left': case 'rowGap': case 'columnGap':
    case 'fontSize': case 'letterSpacing':
      o[k] = unit(v);
      return;
  }
  if (/^(margin|padding)[TRBL]/.test(k) || /^border\w+(Width|Radius)$/.test(k)) o[k] = unit(v);
  else o[k] = v;
};

/** Flatten style arrays (falsy entries skipped) into one longhand object. */
export const flat = (s: unknown, o: Style = {}, width = 0): Style => {
  if (!s) return o;
  if (Array.isArray(s)) for (const x of s) flat(x, o, width);
  else for (const k in s as Style) {
    const v = (s as Style)[k];
    if (k.startsWith('@media')) {
      const m = /^@media\s+\(?(min|max)-width:\s*([\d.]+)(?:pt|px)?\)?$/.exec(k);
      if (m && (m[1] === 'min' ? width >= +m[2] : width <= +m[2])) flat(v, o, width);
    } else if (v !== undefined && v !== null) set(o, k, v);
  }
  return o;
};

// Flattened styles, cached by the style objects they came from (a trie for
// arrays), so the 500 rows of a table share one object and everything
// computed from it. Inline style objects are new on each render and just miss.
type Node = { n?: WeakMap<object, Node>; v?: Style; width?: number };
const root: Node = {};
const EMPTY: Style = {};
export const flatC = (s: unknown, width = 0): Style => {
  if (!s) return EMPTY;
  const list = Array.isArray(s) ? s : [s];
  let node = root;
  for (const x of list) {
    if (!x) continue;
    if (typeof x !== 'object' || Array.isArray(x)) return flat(s, {}, width);
    let next = (node.n ||= new WeakMap()).get(x);
    if (!next) node.n.set(x, (next = {}));
    node = next;
  }
  if (node === root) return EMPTY;
  if (!node.v || node.width !== width) {
    node.width = width;
    node.v = flat(s, {}, width);
  }
  return node.v;
};

const IH = new WeakMap<Style, WeakMap<Style, Style>>();
/** inherit(), cached by (parent, style) pair: both are shared objects in repeated rows. */
export const inheritC = (parent: Style, s: Style): Style => {
  let m = IH.get(parent);
  if (!m) IH.set(parent, (m = new WeakMap()));
  let r = m.get(s);
  if (!r) m.set(s, (r = inherit(parent, s)));
  return r;
};

export const TEXT_PROPS = [
  'color', 'fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'letterSpacing', 'lineHeight',
  'textAlign', 'textDecoration', 'textDecorationColor', 'textTransform', 'whiteSpace',
];

/** Inherited text style for children: the parent's, overridden by this node's. */
export const inherit = (parent: Style, s: Style): Style => {
  let o: Style | undefined;
  for (const k of TEXT_PROPS) if (s[k] !== undefined) (o ||= { ...parent })[k] = s[k];
  return o || parent;
};

// colours ----------------------------------------------------------------

const NAMED: Record<string, string> = {
  black: '000', white: 'fff', red: 'f00', green: '008000', blue: '00f', yellow: 'ff0', orange: 'ffa500',
  gray: '808080', grey: '808080', silver: 'c0c0c0', purple: '800080', navy: '000080', teal: '008080',
  maroon: '800000', lightgray: 'd3d3d3', lightgrey: 'd3d3d3', darkgray: 'a9a9a9', darkgrey: 'a9a9a9',
};

const colors = new Map<string, number[] | null>();

/** [r, g, b, a] in 0..1, or null for none/transparent. */
export const color = (c: unknown): number[] | null => {
  if (typeof c !== 'string' || !c) return null;
  let r = colors.get(c);
  if (r !== undefined) return r;
  let s = c.trim().toLowerCase();
  r = null;
  if (NAMED[s]) s = '#' + NAMED[s];
  if (s[0] === '#') {
    let h = s.slice(1);
    if (h.length <= 4) h = h.replace(/./g, '$&$&');
    const n = parseInt(h.slice(0, 6), 16);
    if (!isNaN(n)) r = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1];
  } else if (s.startsWith('rgb')) {
    const p = s.replace(/[^\d.,%]/g, '').split(',').map(parseFloat);
    r = [p[0] / 255, p[1] / 255, p[2] / 255, p.length > 3 ? p[3] : 1];
  }
  if (r && r[3] === 0) r = null;
  colors.set(c, r);
  return r;
};
