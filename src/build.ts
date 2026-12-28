// Turns JSX (React elements or featherpdf's own) into a box tree. No React
// reconciler: components are plain functions called once, which is all a
// static document needs. Context works; hooks work after enableHooks(React).

import type { Face } from './face.ts';
import type { Img } from './image.ts';
import { extra, pick, weight } from './registry.ts';
import { color, flat, flatC, inherit, inheritC, unit, type Style } from './style.ts';
import { COMPLEX } from './shape.ts';
import { fail } from './util.ts';

export interface FontRef { family: string; w: number; i: boolean; face?: Face }
export interface ImgRef { src: unknown; img?: Img }

export interface Run {
  t: string;
  f: FontRef;
  /** fallback chain (fontFamily lists): each character uses the first font that has it */
  fb?: FontRef[];
  size: number;
  c: number[] | null;
  ls: number;
  lh: number | { m: number } | undefined;
  u: boolean;
  st: boolean;
  dc: number[] | null;
  href?: string;
  /** the text's own font, when f is a fallback */
  own?: FontRef;
}

/** k: 0 word, 1 space, 2 newline; g: glued to the previous word (a run change mid-word, no break allowed) */
export interface Tok { r: Run; t: string; w: number; k: 0 | 1 | 2; g?: boolean }
export interface Line { t: Tok[]; w: number; h: number; a: number; end: boolean }

export interface Box {
  k: 'doc' | 'page' | 'view' | 'text' | 'img';
  t: string;
  s: Style;
  inh: Style;
  c: Box[];
  p: Record<string, any>;
  runs?: Run[];
  tok?: Tok[];
  lines?: Line[];
  lw?: number;
  pre?: boolean;
  ir?: ImgRef;
  href?: string;
  fixed: boolean;
  brk: boolean;
  wrap: boolean;
  abs: boolean;
  /** width the children's percentages are taken from, when it is not this box's own */
  pr?: number;
  mc?: number;
  flexLine?: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageInfo { pageNumber: number; totalPages: number; subPageNumber: number; subPageTotalPages: number }

const FRAG = Symbol.for('react.fragment');
const MEMO = Symbol.for('react.memo');
const FWD = Symbol.for('react.forward_ref');
const CTX = Symbol.for('react.context');
const PROV = Symbol.for('react.provider');
const CONS = Symbol.for('react.consumer');

// A fallback first needed inside a render prop is too late to load: it is left out.
const loaded = (family: string, w: number, i: boolean): boolean => {
  const e = pick(family, w, i);
  return !e || !!e.face;
};

let hook: ((f: () => unknown) => unknown) | null = null;
export const setHookRunner = (h: typeof hook) => (hook = h);

const call = (f: () => unknown) => (hook ? hook(f) : f());

type OnEl = (type: string, props: Record<string, any>) => void;
type OnStr = (s: string) => void;

// Some class components return null until they synchronously create an image
// on mount. Capture that initial state change without starting a React root.
function renderClass(Type: any, props: any) {
  const instance = new Type(props);
  const initial = instance.render();
  if (initial != null || !instance.componentDidMount) return initial;
  let dirty = false;
  const original = instance.setState;
  instance.setState = (update: any) => {
    const patch = typeof update === 'function' ? update(instance.state, props) : update;
    if (patch != null) {
      instance.state = { ...instance.state, ...patch };
      dirty = true;
    }
  };
  try {
    instance.componentDidMount();
    return dirty ? instance.render() : initial;
  } finally {
    instance.setState = original;
    instance.componentWillUnmount?.();
  }
}

/** Walk elements, calling components, until host elements and strings remain. */
export const walk = (el: any, onEl: OnEl, onStr: OnStr): void => {
  if (el == null || typeof el === 'boolean') return;
  if (typeof el === 'string' || typeof el === 'number') return onStr('' + el);
  if (typeof el !== 'object') return;
  if (Array.isArray(el)) {
    for (const x of el) walk(x, onEl, onStr);
    return;
  }
  const t = el.type;
  const p = el.props || {};
  if (typeof t === 'string') return onEl(t, p);
  if (t === FRAG) return walk(p.children, onEl, onStr);
  if (typeof t === 'function')
    return walk(call(() => (t.prototype && t.prototype.isReactComponent ? renderClass(t, p) : t(p))), onEl, onStr);
  const tt = t && t.$$typeof;
  if (tt === MEMO) return walk({ type: t.type, props: p }, onEl, onStr);
  if (tt === FWD) return walk(call(() => t.render(p, p.ref ?? el.ref ?? null)), onEl, onStr);
  if (tt === CONS || (tt === CTX && typeof p.children === 'function'))
    return walk(p.children((t._context || t)._currentValue), onEl, onStr);
  if (tt === PROV || tt === CTX) {
    const ctx = t._context || t;
    const old = ctx._currentValue;
    ctx._currentValue = p.value;
    try {
      walk(p.children, onEl, onStr);
    } finally {
      ctx._currentValue = old;
    }
    return;
  }
  if (typeof el[Symbol.iterator] === 'function') {
    for (const x of el) walk(x, onEl, onStr);
    return;
  }
  fail('unsupported element ' + String(t && (t.displayName || t.name || t.toString())));
};

const KIND: Record<string, Box['k'] | 'link'> = { document: 'doc', page: 'page', view: 'view', text: 'text', image: 'img', link: 'link' };
const LINK = { color: 'blue', textDecoration: 'underline' };
const PH: PageInfo = { pageNumber: 1, totalPages: 1, subPageNumber: 1, subPageTotalPages: 1 };

export class Ctx {
  pageWidth = 0;
  fonts = new Map<string, FontRef>();
  imgs = new Map<unknown, ImgRef>();
  /** set once loading is done: resolves fonts first seen while drawing (page-number render props) */
  late?: (f: FontRef) => void;
  /** the document has text that needs shaping (Indic, Arabic...) */
  cx = false;

  font(family: string, w: number, i: boolean): FontRef {
    const k = family + '|' + w + '|' + i;
    let f = this.fonts.get(k);
    if (!f) {
      this.fonts.set(k, (f = { family, w, i }));
      this.late?.(f);
    }
    return f;
  }

  img(src: unknown): ImgRef {
    let r = this.imgs.get(src);
    if (!r) this.imgs.set(src, (r = { src }));
    return r;
  }

  run(t: string, s: Style, href?: string): Run {
    const tt = s.textTransform;
    if (tt === 'uppercase') t = t.toUpperCase();
    else if (tt === 'lowercase') t = t.toLowerCase();
    else if (tt === 'capitalize') t = t.replace(/(^|\s)\S/g, (m) => m.toUpperCase());
    const lh = s.lineHeight;
    const d = String(s.textDecoration || '');
    if (!this.cx && COMPLEX.test(t)) this.cx = true;
    const w = weight(s.fontWeight);
    const it = s.fontStyle === 'italic' || s.fontStyle === 'oblique';
    const ff = s.fontFamily || 'Helvetica';
    let fams: string[] | null = Array.isArray(ff) ? ff : String(ff).includes(',') ? String(ff).split(',') : null;
    // most text is Latin, which every font has
    const more = extra.families && /[^\0-\u02ff]/.test(t) ? extra.families(t, String(fams ? fams[0] : ff)) : undefined;
    const own = fams?.length || 1;
    if (more?.length) fams = [...(fams || [String(ff)]), ...more];
    const names = fams?.map((x) => String(x).trim().replace(/^["']|["']$/g, ''));
    const fb = names
      ?.filter((x, i) => i < own || (names.indexOf(x) === i && !(this.late && !loaded(x, w, it))))
      .map((x) => this.font(x, w, it));
    return {
      t,
      f: fb ? fb[0] : this.font(ff, w, it),
      fb: fb && fb.length > 1 ? fb : undefined,
      size: typeof s.fontSize === 'number' ? s.fontSize : 18,
      c: color(s.color || 'black'),
      ls: typeof s.letterSpacing === 'number' ? s.letterSpacing : 0,
      lh: typeof lh === 'number' ? { m: lh } : typeof lh === 'string' ? (unit(lh) as number) : undefined,
      u: d.includes('underline'),
      st: d.includes('line-through'),
      dc: color(s.textDecorationColor || s.color || 'black'),
      href,
    };
  }

  runs(out: Run[], children: unknown, s: Style, href?: string): void {
    walk(
      children,
      (t, p) => {
        const k = t.toLowerCase();
        if (k === 'text' || k === 'view') {
          const style = flat(p.style, {}, this.pageWidth);
          if (style.display !== 'none') this.runs(out, p.children, { ...s, ...style }, href);
        } else if (k === 'link') this.runs(out, p.children, { ...s, ...LINK, ...flat(p.style, {}, this.pageWidth) }, p.src ?? p.href);
      },
      (str) => { if (str.length) out.push(this.run(str, s, href)); },
    );
  }

  /** (Re)build a text box's runs, e.g. once page numbers are known. */
  text(b: Box, info: PageInfo): void {
    const runs: Run[] = [];
    this.runs(runs, b.p.render ? b.p.render(info) : b.p.children, b.inh, b.href);
    b.runs = runs;
    b.tok = b.lines = b.lw = b.mc = undefined;
  }

  box(type: string, p: Record<string, any>, inh: Style, info: PageInfo = PH): Box | null {
    const k = KIND[type.toLowerCase()];
    if (!k) fail(`<${type}> is not supported`);
    const s = flatC(p.style, this.pageWidth);
    if (s.display === 'none') return null;
    const href = k === 'link' ? p.src ?? p.href : undefined;
    const b: Box = {
      k: k === 'link' ? 'view' : k,
      t: type,
      s,
      inh: k === 'link' ? inherit({ ...inh, ...LINK }, s) : inheritC(inh, s),
      c: [],
      p,
      href,
      fixed: !!p.fixed,
      brk: !!p.break,
      wrap: p.wrap !== false,
      abs: s.position === 'absolute',
      x: 0,
      y: 0,
      w: 0,
      h: 0,
    };
    if (b.k === 'text') this.text(b, info);
    else if (b.k === 'img') b.ir = this.img(p.src ?? p.source);
    else this.kids(b, p.render ? p.render(info) : p.children, info);
    return b;
  }

  kids(b: Box, children: unknown, info: PageInfo): void {
    b.c = [];
    walk(
      children,
      (t, cp) => {
        const c = this.box(t, cp, b.inh, info);
        if (c) b.c.push(c);
      },
      (str) => {
        // text outside a <Text> is not drawn, as in react-pdf: it is mostly the 0 of
        // {count && <View />}. A link may hold text.
        if (b.t.toLowerCase() === 'link' && str.trim()) b.c.push(this.box('text', { children: str }, b.inh, info)!);
      },
    );
  }
}
