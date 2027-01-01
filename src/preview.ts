// On-screen preview without a PDF: featherpdf lays the document out exactly as
// for the PDF and records each page as drawing steps; this paints them on
// <canvas> elements. Fonts are the same files (handed to the browser as
// FontFaces), so lines break in the same places and text sits at the same
// positions. Works where browsers can't show PDFs inline (phones).
// A separate entry, loaded only when a preview is drawn.

import { _sketch, download, safeFilename, toBlob, type RenderOptions } from './index.ts';
import type { Face } from './face.ts';
import type { Img } from './image.ts';
import { hasSpacing, spread } from './spacing.ts';
import type { Sketch, SketchPage, TextItem } from './render.ts';

export interface PreviewOptions extends RenderOptions {
  /** CSS width of each page in pixels (default: the page width in points) */
  width?: number;
  /** device pixels per CSS pixel (default: window.devicePixelRatio) */
  ratio?: number;
}

// fonts ----------------------------------------------------------------------

const families = new WeakMap<Uint8Array, Promise<string>>();
let seq = 0;

/** CSS font for a face: built-in fonts map to their usual stand-ins, custom fonts load from their bytes. */
const css = (f: Face): Promise<string> | string => {
  const std = (f as any).name;
  if (typeof std === 'string') {
    const fam = /^Times/.test(std) ? '"Times New Roman",Times,serif' : /^Courier/.test(std) ? '"Courier New",Courier,monospace' : 'Helvetica,Arial,sans-serif';
    return `${/Italic|Oblique/.test(std) ? 'italic ' : ''}${/Bold/.test(std) ? 'bold ' : ''}{size}px ${fam}`;
  }
  const b: Uint8Array = (f as any).b;
  let p = families.get(b);
  if (!p) {
    const name = 'featherpdf' + ++seq;
    const ff = new FontFace(name, b as BufferSource);
    p = ff.load().then(() => ((document.fonts as any).add(ff), `{size}px "${name}"`));
    families.set(b, p);
  }
  return p;
};

const bitmaps = new WeakMap<Img, Promise<ImageBitmap | null>>();
const bitmap = (i: Img) => {
  let p = bitmaps.get(i);
  if (!p) bitmaps.set(i, (p = createImageBitmap(new Blob([i.raw as BlobPart])).catch(() => null)));
  return p;
};

// painting -------------------------------------------------------------------

const rgb = (c: number[]) => `rgb(${c[0] * 255},${c[1] * 255},${c[2] * 255})`;
const TOK = /\[[^\]]*\]|\/[^\s/[\]()<>]+|\S+/g;

// Drawing steps are parsed once per page into [operator, ...numbers or name]
// lists, so zooming or scrolling back repaints without re-reading text.
type Op = TextItem | (string | number | number[])[];
const compiled = new WeakMap<SketchPage, Op[]>();
const compile = (p: SketchPage): Op[] => {
  let out = compiled.get(p);
  if (out) return out;
  out = [];
  let a: (string | number | number[])[] = [];
  for (const op of p.ops) {
    if (typeof op !== 'string') {
      out.push(op);
      continue;
    }
    for (const m of op.matchAll(TOK)) {
      const t = m[0];
      const n = +t;
      if (t[0] === '[') a.push(t.slice(1, -1).trim().split(/\s+/).filter(Boolean).map(Number));
      else if (t[0] === '/') a.push(t.slice(1));
      else if (n === n) a.push(n);
      else {
        a.unshift(t);
        out.push(a);
        a = [];
      }
    }
  }
  compiled.set(p, out);
  return out;
};

const paint = (g: CanvasRenderingContext2D, p: SketchPage, k: number, sk: Sketch, fonts: Map<Face, string>, bms: Map<Img, ImageBitmap | null>) => {
  g.setTransform(k, 0, 0, -k, 0, p.H * k); // PDF space: y up, origin bottom left
  g.fillStyle = '#fff';
  g.fillRect(0, 0, p.W, p.H);
  g.fillStyle = g.strokeStyle = '#000';
  g.lineWidth = 1;
  g.beginPath();
  let clip = false;
  for (const op of compile(p)) {
    if (!Array.isArray(op)) {
      text(g, op, fonts);
      continue;
    }
    const a = op as any[];
    switch (a[0]) {
      case 'q': g.save(); break;
      case 'Q': g.restore(); break;
      case 'cm': g.transform(a[1], a[2], a[3], a[4], a[5], a[6]); break;
      case 're': g.rect(a[1], a[2], a[3], a[4]); break;
      case 'm': g.moveTo(a[1], a[2]); break;
      case 'l': g.lineTo(a[1], a[2]); break;
      case 'c': g.bezierCurveTo(a[1], a[2], a[3], a[4], a[5], a[6]); break;
      case 'h': g.closePath(); break;
      case 'f': g.fill(); g.beginPath(); break;
      case 'S': g.stroke(); g.beginPath(); break;
      case 'W': clip = true; break;
      case 'n': if (clip) g.clip(); clip = false; g.beginPath(); break;
      case 'g': g.fillStyle = rgb([a[1], a[1], a[1]]); break;
      case 'rg': g.fillStyle = rgb([a[1], a[2], a[3]]); break;
      case 'G': g.strokeStyle = rgb([a[1], a[1], a[1]]); break;
      case 'RG': g.strokeStyle = rgb([a[1], a[2], a[3]]); break;
      case 'w': g.lineWidth = a[1]; break;
      case 'd': g.setLineDash(a[1]); g.lineDashOffset = a[2]; break;
      case 'gs': g.globalAlpha = sk.gs.get(a[1]) ?? 1; break;
      case 'Do': {
        const bm = bms.get(sk.imgs.get(a[1])!);
        if (bm) {
          // the image fills the unit square of the current transform, first row at the top
          g.save();
          g.transform(1, 0, 0, -1, 0, 1);
          g.drawImage(bm, 0, 0, 1, 1);
          g.restore();
        }
      }
    }
  }
};

const text = (g: CanvasRenderingContext2D, t: TextItem, fonts: Map<Face, string>) => {
  if (t.c[3] === 0) return; // transparent text: only in the text layer
  g.save();
  g.translate(t.x, t.y);
  g.scale(1, -1);
  g.font = fonts.get(t.f)!.replace('{size}', String(t.size));
  g.fillStyle = rgb(t.c);
  if (t.ls && !hasSpacing(g)) for (const [c, x] of spread(g, t.t, t.ls)) g.fillText(c, x, 0);
  else {
    if (t.ls) g.letterSpacing = t.ls + 'px';
    g.fillText(t.t, 0, 0);
  }
  g.restore();
};

const prepare = async (doc: unknown, o: PreviewOptions) => {
  const sk = await _sketch(doc, o);
  const faces = new Set<Face>();
  for (const p of sk.pages) for (const op of p.ops) if (typeof op !== 'string') faces.add(op.f);
  const fonts = new Map<Face, string>();
  const bms = new Map<Img, ImageBitmap | null>();
  await Promise.all([
    ...[...faces].map(async (f) => fonts.set(f, await css(f))),
    ...[...sk.imgs.values()].map(async (i) => bms.set(i, await bitmap(i))),
  ]);
  const ratio = o.ratio || (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
  return { sk, fonts, bms, ratio };
};

const canvas = (p: SketchPage, cssW: number, ratio: number, sk: Sketch, fonts: Map<Face, string>, bms: Map<Img, ImageBitmap | null>) => {
  let k = (cssW / p.W) * ratio;
  const area = p.W * p.H * k * k;
  if (area > 16e6) k *= Math.sqrt(16e6 / area); // browsers refuse bigger canvases (iOS: 16.7M pixels)
  const c = document.createElement('canvas');
  c.width = Math.round(p.W * k);
  c.height = Math.round(p.H * k);
  c.style.width = cssW + 'px';
  c.style.height = (cssW * p.H) / p.W + 'px';
  paint(c.getContext('2d')!, p, k, sk, fonts, bms);
  return c;
};

/**
 * Draw `doc` as one <canvas> per page, without building a PDF. Each canvas
 * is `width` CSS pixels wide and sharp on high-density screens.
 */
export const toCanvases = async (doc: unknown, o: PreviewOptions = {}): Promise<HTMLCanvasElement[]> => {
  const { sk, fonts, bms, ratio } = await prepare(doc, o);
  return sk.pages.map((p) => canvas(p, o.width || p.W, ratio, sk, fonts, bms));
};

let styled = false;
const STYLE =
  '.fpdf-text{position:absolute;inset:0;overflow:hidden;line-height:1;color:transparent;-webkit-text-size-adjust:none;text-size-adjust:none}' +
  '.fpdf-text span{position:absolute;white-space:pre;line-height:1;transform-origin:0 0;cursor:text}' +
  '.fpdf-text ::selection{background:rgba(0,100,255,.25);color:transparent}' +
  '.fpdf-text a{position:absolute;z-index:2}' +
  '.fpdf-text span{z-index:1}' +
  '.fpdf-end{position:absolute;inset:0;z-index:0;cursor:default;user-select:none;-webkit-user-select:none}';

// Blank space between words would otherwise resolve to wherever the browser
// likes (often far down the page). It's covered by an unselectable block, and
// a drag over it ends the selection at the nearest text in reading order.
const blank = (layer: HTMLElement, end: HTMLElement) =>
  end.addEventListener('pointermove', (e) => {
    const sel = getSelection();
    if (!(e.buttons & 1) || !sel?.rangeCount || !layer.contains(sel.anchorNode)) return;
    const x = e.clientX, y = e.clientY;
    const spans = layer.querySelectorAll('span');
    let before: Text | undefined, after: Text | undefined;
    for (const sp of spans) {
      const r = sp.getBoundingClientRect(), t = sp.firstChild as Text;
      if (r.bottom < y || (r.top <= y && r.left <= x)) before = t;
      else if (!after) after = t;
    }
    const down = !after || !sel.anchorNode || after.compareDocumentPosition(sel.anchorNode) & Node.DOCUMENT_POSITION_PRECEDING;
    if (down && before) sel.extend(before, before.length);
    else if (after) sel.extend(after, 0);
  });

type State = Awaited<ReturnType<typeof prepare>>;

const style = () => {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const st = document.createElement('style');
  st.textContent = STYLE;
  document.head.appendChild(st);
};

/** The invisible text layer of a page at `s` CSS px per point: selectable text and links. */
const textLayer = (st: State, p: SketchPage, s: number, g: CanvasRenderingContext2D): HTMLDivElement => {
  const { fonts } = st;
  const layer = document.createElement('div');
  layer.className = 'fpdf-text';
  for (const op of p.ops) {
    if (typeof op === 'string') continue;
    const span = document.createElement('span');
    const px = op.size * s;
    const font = fonts.get(op.f)!.replace('{size}', String(px));
    span.textContent = op.a ? op.t + ' ' : op.t;
    span.style.font = font;
    // place the baseline where the canvas drew it: with line-height 1 the
    // baseline sits half the leftover leading plus the ascender below the top
    const asc = op.f.asc;
    const top = (p.H - op.y) * s - ((1 - (asc - op.f.desc)) / 2 + asc) * px;
    g.font = font;
    // stretch to the width the canvas used (a trailing space just overhangs)
    const mw = g.measureText(op.t).width;
    const sx = mw > 0 ? (op.w * s) / mw : 1;
    span.style.left = op.x * s + 'px';
    span.style.top = top + 'px';
    if (Math.abs(sx - 1) > 0.001) span.style.transform = `scaleX(${sx})`;
    layer.appendChild(span);
    if (op.e) layer.appendChild(document.createElement('br'));
  }
  for (const l of p.links) {
    const a = document.createElement('a');
    a.href = l.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = l.href;
    a.style.cssText = `left:${l.x * s}px;top:${l.y * s}px;width:${l.w * s}px;height:${l.h * s}px`;
    layer.appendChild(a);
  }
  const end = document.createElement('div');
  end.className = 'fpdf-end';
  layer.append(end);
  blank(layer, end);
  return layer;
};

const pageDiv = (st: State, p: SketchPage, cssW: number, g: CanvasRenderingContext2D, ratio = st.ratio): HTMLDivElement => {
  const page = document.createElement('div');
  page.style.cssText = `position:relative;width:${cssW}px;height:${(cssW * p.H) / p.W}px`;
  const c = canvas(p, cssW, ratio, st.sk, st.fonts, st.bms);
  c.style.display = 'block';
  page.append(c, textLayer(st, p, cssW / p.W, g));
  return page;
};

/**
 * Like toCanvases, but each page is a <div> with the canvas plus an invisible
 * text layer on top, so text can be selected, copied and found with the
 * browser's find, and links are clickable.
 */
export const toPages = async (doc: unknown, o: PreviewOptions = {}): Promise<HTMLDivElement[]> => {
  const st = await prepare(doc, o);
  style();
  const g = document.createElement('canvas').getContext('2d')!;
  return st.sk.pages.map((p) => pageDiv(st, p, o.width || p.W, g));
};

// printing -------------------------------------------------------------------

/**
 * Print the document from the page itself, so it works where browsers can't
 * show PDFs (phones): pages are drawn at print resolution and only they print.
 */
const printState = (st: State) =>
  new Promise<void>((done) => {
    const box = document.createElement('div');
    box.className = 'fpdf-print';
    const p0 = st.sk.pages[0];
    const css = document.createElement('style');
    css.textContent =
      `.fpdf-print{display:none}@media print{body>:not(.fpdf-print){display:none!important}.fpdf-print{display:block}` +
      `.fpdf-print img{display:block;break-after:page;page-break-after:always}}@page{size:${p0.W}pt ${p0.H}pt;margin:0}`;
    const imgs = st.sk.pages.map((p) => {
      const c = canvas(p, p.W, 200 / 72, st.sk, st.fonts, st.bms); // about 200 dpi
      const img = new Image();
      img.style.cssText = `width:${p.W}pt;height:${p.H}pt`;
      img.src = c.toDataURL('image/png');
      return img;
    });
    box.append(css, ...imgs);
    document.body.appendChild(box);
    let gone = false;
    const clean = () => {
      if (gone) return;
      gone = true;
      box.remove();
      removeEventListener('afterprint', clean);
      done();
    };
    Promise.all(imgs.map((i) => i.decode().catch(() => {}))).then(() => {
      addEventListener('afterprint', clean);
      print();
      setTimeout(clean, 1000); // print() returns once the dialog closes where afterprint doesn't fire
    });
  });

/** Print the document: its pages only, at print resolution, from the current page. */
export const printDoc = async (doc: unknown, o: RenderOptions = {}): Promise<void> => printState(await prepare(doc, o));

// viewer ---------------------------------------------------------------------

export interface ViewerOptions extends RenderOptions {
  /** show the toolbar (default true) */
  toolbar?: boolean;
  /** zoom to open at, 1 is 100%; a page too wide for the viewer is shrunk to fit (default: fit to width) */
  zoom?: number;
  /**
   * prints instead of the viewer: gets the finished PDF and its file name. For apps whose
   * window.print() can't print the page, such as desktop shells that replace it.
   */
  onPrint?: (pdf: Blob, filename: string) => void | Promise<void>;
  /** called when the document can't be shown, printed or downloaded, once per document (default: console.error) */
  onError?: (error: unknown) => void;
}

export type FitMode = 'width' | 'page';

export interface Viewer {
  /** show another document (or the same one, changed) */
  update(doc: unknown): void;
  zoomIn(): void;
  zoomOut(): void;
  /** zoom so the widest page fills the width, or so whole pages fit */
  fit(mode?: FitMode): void;
  /** scroll to a page, counted from 1 */
  goTo(page: number): void;
  /** turn the pages a quarter turn clockwise (1) or counterclockwise (-1) */
  rotate(dir?: 1 | -1): void;
  /** show pages side by side in pairs */
  twoPage(on: boolean): void;
  print(): Promise<void>;
  download(): Promise<void>;
  destroy(): void;
}

const ICON: Record<string, string> = {
  side: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  out: '<path d="M5 12h14"/>',
  in: '<path d="M5 12h14M12 5v14"/>',
  width: '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
  page: '<rect x="6" y="3" width="12" height="18" rx="1.5"/><path d="M9 10l3-3 3 3M9 14l3 3 3-3"/>',
  rot: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/>',
  down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  print: '<path d="M7 9V4h10v5M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2"/><path d="M7 14h10v6H7z"/>',
  more: '<circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/>',
};
const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const PX = 96 / 72; // 100% = the page's real size on screen
const LAYER = 2; // CSS px per point that text layers are built at
const GAP = 12;

const BAR_STYLE =
  '.fpdf-v{position:relative;display:flex;flex-direction:column;overflow:hidden;font:13px/1.2 system-ui,sans-serif;color:#f1f3f4;background:#282828;color-scheme:dark}' +
  '.fpdf-bar{position:relative;display:flex;align-items:center;gap:2px;height:52px;padding:0 12px;flex:none;background:#323639;box-shadow:0 2px 5px #0005;z-index:1;font-variant-numeric:tabular-nums;user-select:none;-webkit-user-select:none}' +
  '.fpdf-v button{display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:none;color:inherit;cursor:pointer;flex:none;font:inherit}' +
  '.fpdf-v button:hover{background:#ffffff1f}.fpdf-v button:disabled{opacity:.4;cursor:default;background:none}' +
  '.fpdf-v button:focus-visible,.fpdf-v input:focus-visible{outline:2px solid #8ab4f8;outline-offset:-2px}' +
  '.fpdf-v svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}' +
  '.fpdf-bar .z{min-width:46px;line-height:24px;text-align:center;background:#202124;border-radius:3px}.fpdf-bar .sp{flex:1;min-width:4px}.fpdf-bar .sep{width:1px;height:20px;background:#ffffff40;margin:0 6px;flex:none}' +
  '.fpdf-bar .name{margin-left:10px;max-width:30%;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}' +
  '.fpdf-bar .pg{display:flex;align-items:center;gap:4px;flex:none}' +
  '.fpdf-bar input{width:3ch;box-sizing:content-box;height:22px;padding:0 4px;border:0;border-radius:3px;text-align:center;font:inherit;color:inherit;background:#202124}' +
  '.fpdf-narrow .fpdf-bar{height:44px;padding:0 4px;gap:0;overflow-x:auto}.fpdf-narrow .fpdf-bar button{width:28px}' +
  '.fpdf-narrow .wide{display:none!important}' +
  '.fpdf-body{position:relative;display:flex;flex:1;min-height:0}' +
  '.fpdf-scroll{position:relative;flex:1;min-width:0;overflow:auto;scrollbar-gutter:stable;outline:none;background:#282828}' +
  '.fpdf-sheet{width:max-content;min-width:100%;padding:12px;box-sizing:border-box}' +
  '.fpdf-row{display:flex;justify-content:center;gap:12px;margin-bottom:12px}' +
  '.fpdf-pg{position:relative;flex:none;background:#fff;color:#000;box-shadow:0 2px 6px #0008}.fpdf-sheet>.fpdf-pg{margin:0 auto 12px}' +
  // pages off screen skip layout and paint (they stay findable)
  '.fpdf-sheet .fpdf-pg{content-visibility:auto}' +
  '.fpdf-pg>div{position:absolute;left:0;top:0;transform-origin:0 0}' +
  '.fpdf-side{flex:none;width:0;overflow:auto;background:#323639;border-right:1px solid #202124;visibility:hidden}' +
  '.fpdf-side.open{width:152px;visibility:visible}' +
  '.fpdf-narrow .fpdf-side.open{position:absolute;z-index:3;top:0;bottom:0;left:0;box-shadow:2px 0 8px rgba(0,0,0,.2)}' +
  '.fpdf-side button{display:block;width:auto;height:auto;margin:12px auto;padding:4px;text-align:center}' +
  '.fpdf-side .fpdf-pg{margin:0 auto 4px;pointer-events:none}.fpdf-side .on .fpdf-pg{outline:3px solid #8ab4f8}' +
  '.fpdf-menu{position:absolute;z-index:4;top:46px;right:6px;min-width:220px;padding:4px 0;background:#35363a;border:1px solid #555;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.15)}' +
  '.fpdf-menu button{display:flex;width:100%;height:34px;padding:0 14px;gap:10px;justify-content:flex-start;align-items:center;border-radius:0;text-align:left;white-space:nowrap}' +
  '.fpdf-menu .ck{width:16px;text-align:center}' +
  '.fpdf-dlg{position:absolute;z-index:5;inset:0;display:grid;place-items:center;background:rgba(0,0,0,.35)}' +
  '.fpdf-dlg>div{width:min(420px,calc(100% - 32px));max-height:calc(100% - 32px);overflow:auto;box-sizing:border-box;padding:20px;background:#35363a;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.25)}' +
  '.fpdf-dlg h2{margin:0 0 12px;font-size:16px;font-weight:600}.fpdf-dlg table{width:100%;border-collapse:collapse}' +
  '.fpdf-dlg th{padding:5px 12px 5px 0;color:#bdc1c6;font-weight:400;text-align:left;vertical-align:top;white-space:nowrap}.fpdf-dlg td{padding:5px 0;word-break:break-word}' +
  '.fpdf-dlg .ok{width:auto;height:32px;margin:16px 0 0 auto;padding:0 16px;background:#8ab4f8;color:#202124;border-radius:16px}';

const el_ = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const svg = (k: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;

/** A page turned by `rot` degrees: a box with the turned size holding the page. */
const turned = (inner: HTMLElement, w: number, h: number, rot: number) => {
  const box = el_('div', 'fpdf-pg');
  const side = rot % 180 !== 0;
  box.style.width = (side ? h : w) + 'px';
  box.style.height = (side ? w : h) + 'px';
  if (rot) inner.style.transform = rot === 90 ? `translate(${h}px,0) rotate(90deg)` : rot === 180 ? `translate(${w}px,${h}px) rotate(180deg)` : `translate(0,${w}px) rotate(270deg)`;
  box.append(inner);
  return box;
};

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();
const bytes = (n: number) =>
  (n < 1024 ? n + ' bytes' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB') +
  (n < 1024 ? '' : ` (${n.toLocaleString('en-US')} bytes)`);
const sizes = new WeakMap<object, Promise<number>>();

/**
 * A complete viewer in `el`: pages drawn by featherpdf with selectable text,
 * and a toolbar like a browser's PDF viewer: thumbnails, file name, page
 * number to jump to, zoom, fit to width or page, rotate, download, print and
 * a menu with two-page view and document properties. Ctrl/Cmd + wheel,
 * trackpad pinch and Ctrl/Cmd +, -, 0 zoom too.
 */
export const mountViewer = (el: HTMLElement, doc: unknown, o: ViewerOptions = {}): Viewer => {
  style();
  if (!document.getElementById('fpdf-bar-style')) {
    const st = el_('style');
    st.id = 'fpdf-bar-style';
    st.textContent = BAR_STYLE;
    document.head.appendChild(st);
  }
  const g = document.createElement('canvas').getContext('2d')!;
  const btn = (k: string, label: string, on: () => void, cls = '') => {
    const b = el_('button', cls);
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.innerHTML = svg(k);
    b.onclick = on;
    return b;
  };

  el.classList.add('fpdf-v');
  const body = el_('div', 'fpdf-body');
  const side = el_('div', 'fpdf-side');
  side.setAttribute('aria-label', 'Thumbnails');
  const scroller = el_('div', 'fpdf-scroll');
  scroller.tabIndex = 0;
  const sheet = el_('div', 'fpdf-sheet');
  scroller.append(sheet);
  body.append(side, scroller);

  // toolbar
  const name = el_('div', 'name wide');
  const pgIn = el_('input');
  pgIn.inputMode = 'numeric';
  pgIn.setAttribute('aria-label', 'Page number');
  const pgN = el_('span');
  const pg = el_('div', 'pg');
  pg.append(pgIn, pgN);
  const zoom = el_('div', 'z');
  const outB = btn('out', 'Zoom out', () => step(-1));
  const inB = btn('in', 'Zoom in', () => step(1));
  const fitB = btn('page', 'Fit to page', () => v.fit(mode === 'width' ? 'page' : 'width'));
  const sideB = btn('side', 'Thumbnails', () => toggleSide());
  const downB = btn('down', 'Download', () => void v.download().catch(fail));
  const printB = btn('print', 'Print', () => void v.print().catch(fail));
  const moreB = btn('more', 'More actions', () => (menu ? closeMenu() : openMenu()));
  moreB.setAttribute('aria-haspopup', 'menu');
  const bar = el_('div', 'fpdf-bar');
  bar.setAttribute('role', 'toolbar');
  const rotB = btn('rot', 'Rotate counterclockwise', () => v.rotate(-1), 'wide');
  rotB.firstElementChild!.setAttribute('style', 'transform:scaleX(-1)');
  bar.append(sideB, name, el_('div', 'sp'), pg, el_('div', 'sep wide'), outB, zoom, inB, el_('div', 'sep wide'), fitB, rotB, el_('div', 'sp'), downB, printB, moreB);
  el.replaceChildren(...(o.toolbar === false ? [body] : [bar, body]));

  let cur = doc;
  let st: State | undefined;
  let scale = 0; // CSS px per point
  let mode: FitMode | 'open' | null = o.zoom ? 'open' : 'width';
  let rot = 0;
  let two = false;
  let run = 0;
  let failed = 0;
  const fail = (e: unknown) => {
    if (failed === run) return;
    failed = run;
    (o.onError || console.error)(e);
  };
  let boxes: HTMLElement[] = [];
  let at = 0; // current page index

  const dims = (p: SketchPage) => (rot % 180 ? [p.H, p.W] : [p.W, p.H]);
  const fitScale = (m: FitMode | 'open') => {
    const n = two ? 2 : 1;
    const w = Math.max(...st!.sk.pages.map((p) => dims(p)[0])) * n;
    const h = Math.max(...st!.sk.pages.map((p) => dims(p)[1]));
    const sw = (scroller.clientWidth - 2 * GAP - GAP * (n - 1)) / w;
    return Math.max(0.05, m === 'page' ? Math.min(sw, (scroller.clientHeight - 2 * GAP) / h) : m === 'open' ? Math.min(sw, o.zoom! * PX) : sw);
  };
  // Pages: a box of the right size each; the text layer is built once and
  // scaled with CSS, and canvases are painted only near the view (and
  // dropped far from it), so zoom and big documents stay quick.
  interface PV { p: SketchPage; box: HTMLElement; inner: HTMLElement; layer?: HTMLElement; base: number; cv?: HTMLCanvasElement; k: number; near: boolean }
  let views: PV[] = [];
  let viewsFor: State | undefined;
  const ratio = () => (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
  const ensureLayer = (v: PV) => {
    if (v.layer || viewsFor !== st) return;
    const p = v.p;
    // built at one comfortable size and scaled: tiny font sizes would round glyph metrics
    const layer = textLayer(st!, p, LAYER, g);
    layer.style.cssText = `width:${p.W * LAYER}px;height:${p.H * LAYER}px;right:auto;bottom:auto;transform-origin:0 0`;
    v.layer = layer;
    v.base = LAYER;
    v.inner.append(layer);
    place(v);
  };
  // text layers for pages out of view are built when the browser is idle
  let idle = 0;
  const later = (fn: (deadline?: IdleDeadline) => void) =>
    typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 500 }) : (setTimeout(fn, 16) as unknown as number);
  const fillLayers = (d?: IdleDeadline) => {
    idle = 0;
    let n = 0;
    for (const v of views) {
      if (v.layer) continue;
      if (d ? d.timeRemaining() < 4 : n++ >= 4) return void (idle = later(fillLayers));
      ensureLayer(v);
    }
  };
  const paintView = (v: PV) => {
    try {
      paint(v);
    } catch (e) {
      fail(e);
    }
  };
  const paint = (v: PV) => {
    ensureLayer(v);
    if (v.k === scale && v.cv) return;
    const c = canvas(v.p, v.p.W * scale, st!.ratio || ratio(), st!.sk, st!.fonts, st!.bms);
    c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%';
    v.cv ? v.cv.replaceWith(c) : v.inner.prepend(c);
    v.cv = c;
    v.k = scale;
  };
  const io =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (es) => {
            for (const e of es) {
              const v = views[+(e.target as HTMLElement).dataset.i!];
              if (!v || v.box !== e.target) continue;
              v.near = e.isIntersecting;
              if (v.near) paintView(v);
              else if (v.cv) {
                // far away: free the pixels (phones run out of canvas memory)
                v.cv.width = v.cv.height = 0;
                v.cv.remove();
                v.cv = undefined;
              }
            }
          },
          { root: scroller, rootMargin: '100% 50%' },
        )
      : null;
  const place = (v: PV) => {
    const w = v.p.W * scale, h = v.p.H * scale;
    const side = rot % 180 !== 0;
    v.box.style.width = (side ? h : w) + 'px';
    v.box.style.height = (side ? w : h) + 'px';
    v.inner.style.width = w + 'px';
    v.inner.style.height = h + 'px';
    v.inner.style.transform = rot === 90 ? `translate(${h}px,0) rotate(90deg)` : rot === 180 ? `translate(${w}px,${h}px) rotate(180deg)` : rot === 270 ? `translate(0,${w}px) rotate(270deg)` : '';
    if (v.layer) v.layer.style.transform = scale === v.base ? '' : `scale(${scale / v.base})`;
  };
  const build = () => {
    io?.disconnect();
    for (const v of views) if (v.cv) v.cv.width = v.cv.height = 0;
    viewsFor = st;
    views = st!.sk.pages.map((p, i) => {
      const box = el_('div', 'fpdf-pg');
      box.dataset.i = String(i);
      const inner = el_('div');
      box.append(inner);
      const v: PV = { p, box, inner, base: scale, k: 0, near: false };
      io?.observe(box);
      return v;
    });
    if (idle && typeof cancelIdleCallback === 'function') cancelIdleCallback(idle);
    idle = later(fillLayers);
  };

  const show = (next: number, keep: 'view' | 'page' = 'view') => {
    if (!st) return;
    const was = boxes.length;
    const fx = (scroller.scrollLeft + scroller.clientWidth / 2) / (scroller.scrollWidth || 1);
    const fy = (scroller.scrollTop + scroller.clientHeight / 2) / (scroller.scrollHeight || 1);
    scale = next;
    if (viewsFor !== st) build();
    for (const v of views) place(v);
    // pages already on screen: repaint at the new size (meanwhile the old canvas stretches)
    for (const v of views) if (v.near || !io) paintView(v);
    boxes = views.map((v) => v.box);
    if (two) {
      const rows: HTMLElement[] = [];
      for (let i = 0; i < boxes.length; i += 2) {
        const r = el_('div', 'fpdf-row');
        r.append(...boxes.slice(i, i + 2));
        rows.push(r);
      }
      sheet.replaceChildren(...rows);
    } else sheet.replaceChildren(...boxes);
    if (keep === 'page') goTo(at);
    else if (was) {
      scroller.scrollLeft = fx * scroller.scrollWidth - scroller.clientWidth / 2;
      scroller.scrollTop = fy * scroller.scrollHeight - scroller.clientHeight / 2;
    }
    zoom.textContent = Math.round((scale / PX) * 100) + '%';
    outB.disabled = scale / PX <= STEPS[0] + 1e-3;
    inB.disabled = scale / PX >= STEPS[STEPS.length - 1] - 1e-3;
    // the button offers the other fit
    const nextFit = mode === 'width' ? 'page' : 'width';
    fitB.innerHTML = svg(nextFit);
    fitB.title = nextFit === 'page' ? 'Fit to page' : 'Fit to width';
    fitB.setAttribute('aria-label', fitB.title);
    onScroll();
  };
  const step = (dir: number) => {
    if (!st) return;
    const z = scale / PX;
    const next = dir > 0 ? STEPS.find((s) => s > z + 1e-3) : [...STEPS].reverse().find((s) => s < z - 1e-3);
    if (next) (mode = null), show(next * PX);
  };
  const goTo = (i: number) => {
    if (!boxes.length) return;
    at = Math.max(0, Math.min(boxes.length - 1, i));
    scroller.scrollTop = boxes[at].offsetTop - GAP;
    mark();
  };
  const mark = () => {
    if (document.activeElement !== pgIn) pgIn.value = boxes.length ? String(at + 1) : '';
    pgIn.style.width = String(boxes.length).length + 1 + 'ch';
    pgN.textContent = '/ ' + boxes.length;
    side.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === at));
  };
  const onScroll = () => {
    if (!boxes.length) return mark();
    const y = scroller.scrollTop + scroller.clientHeight / 3;
    let i = 0;
    while (i < boxes.length - 1 && boxes[i].offsetTop + boxes[i].offsetHeight < y) i++;
    // at the very bottom, the last page is the current one
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) i = boxes.length - (two && boxes.length % 2 === 0 ? 2 : 1);
    if (i !== at) {
      at = i;
      side.querySelector('.on')?.scrollIntoView?.({ block: 'nearest' });
    }
    mark();
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });

  const jump = () => {
    const n = parseInt(pgIn.value, 10);
    if (n === n) goTo(n - 1);
    pgIn.value = boxes.length ? String(at + 1) : ''; // show the page actually shown
  };
  pgIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') jump(), pgIn.select();
    else if (e.key === 'Escape') (pgIn.value = String(at + 1)), pgIn.blur();
  });
  pgIn.addEventListener('change', jump);
  pgIn.addEventListener('focus', () => pgIn.select());
  pgIn.addEventListener('blur', mark);

  // thumbnails
  let thumbsFor: unknown;
  let thumbsRot = 0;
  // thumbnails: painted as they scroll into the sidebar
  const tio =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (es) => {
            for (const e of es) {
              const d = e.target as HTMLElement & { paint?: () => void };
              if (e.isIntersecting && d.paint) d.paint(), (d.paint = undefined), tio!.unobserve(d);
            }
          },
          { root: side, rootMargin: '200px 0px' },
        )
      : null;
  const thumbs = () => {
    if (!st || !side.classList.contains('open') || (thumbsFor === st && thumbsRot === rot)) return;
    thumbsFor = st;
    thumbsRot = rot;
    tio?.disconnect();
    const now = st;
    side.replaceChildren(
      ...st.sk.pages.map((p, i) => {
        const b = el_('button');
        b.type = 'button';
        b.setAttribute('aria-label', 'Page ' + (i + 1));
        const s = 112 / Math.max(...dims(p));
        const d = el_('div') as HTMLDivElement & { paint?: () => void };
        d.style.cssText = `width:${p.W * s}px;height:${p.H * s}px`;
        d.paint = () => {
          const c = canvas(p, p.W * s, ratio(), now.sk, now.fonts, now.bms);
          c.style.display = 'block';
          d.append(c);
        };
        const t = turned(d, p.W * s, p.H * s, rot);
        if (tio) tio.observe(d);
        else d.paint();
        b.append(t, el_('div', '', String(i + 1)));
        b.onclick = () => {
          goTo(i);
          if (el.classList.contains('fpdf-narrow')) toggleSide(false);
        };
        return b;
      }),
    );
    mark();
  };
  const toggleSide = (open = !side.classList.contains('open')) => {
    side.classList.toggle('open', open);
    sideB.setAttribute('aria-pressed', String(open));
    thumbs();
  };

  // menu
  let menu: HTMLElement | null = null;
  const outside = (e: Event) => {
    if (menu && !menu.contains(e.target as Node) && !moreB.contains(e.target as Node)) closeMenu();
  };
  const closeMenu = () => {
    menu?.remove();
    menu = null;
    moreB.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
  };
  const openMenu = () => {
    menu = el_('div', 'fpdf-menu');
    menu.setAttribute('role', 'menu');
    const item = (label: string, on: () => void, checked?: boolean) => {
      const b = el_('button');
      b.type = 'button';
      b.setAttribute('role', checked === undefined ? 'menuitem' : 'menuitemcheckbox');
      if (checked !== undefined) b.setAttribute('aria-checked', String(checked));
      b.append(el_('span', 'ck', checked ? '✓' : ''), el_('span', '', label));
      b.onclick = () => (closeMenu(), on());
      return b;
    };
    menu.append(
      item('Rotate clockwise', () => v.rotate(1)),
      item('Rotate counterclockwise', () => v.rotate(-1)),
      item('Two-page view', () => v.twoPage(!two), two),
      item('Document properties…', props),
    );
    bar.append(menu);
    moreB.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside, true);
    (menu.firstChild as HTMLElement).focus();
  };

  const viewerName = () => o.filename || st?.sk.meta?.title?.replace(/[/\\]+/g, '-') || '';

  // document properties
  const props = () => {
    if (!st) return;
    const m = st.sk.meta || {};
    const p = st.sk.pages[0];
    const mm = (pt: number) => Math.round((pt / 72) * 25.4);
    const inch = (pt: number) => fmt(pt / 72);
    const rows: [string, string | undefined][] = [
      ['File name', safeFilename(viewerName())],
      ['File size', 'Calculating…'],
      ['Title', m.title],
      ['Author', m.author],
      ['Subject', m.subject],
      ['Keywords', m.keywords],
      ['Creator', m.creator],
      ['Producer', m.producer || 'featherpdf'],
      ['Language', m.language],
      ['Pages', String(st.sk.pages.length)],
      ['Page size', `${mm(p.W)} × ${mm(p.H)} mm (${inch(p.W)} × ${inch(p.H)} in)`],
    ];
    const dlg = el_('div', 'fpdf-dlg');
    const card = el_('div');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'Document properties');
    const t = el_('table');
    let sizeCell: HTMLElement | undefined;
    for (const [k, val] of rows) {
      const tr = el_('tr');
      const td = el_('td', '', val || '–');
      if (k === 'File size') sizeCell = td;
      tr.append(el_('th', '', k), td);
      t.append(tr);
    }
    // the size of the PDF a download gives: built once per document, only when asked
    const forSt = st;
    (sizes.get(forSt) || (sizes.set(forSt, toBlob(cur, o).then((b) => b.size)), sizes.get(forSt)!)).then(
      (n) => sizeCell && (sizeCell.textContent = bytes(n)),
      () => sizeCell && (sizeCell.textContent = '–'),
    );
    const ok = el_('button', 'ok', 'Close');
    ok.type = 'button';
    const close = () => (dlg.remove(), moreB.focus());
    ok.onclick = close;
    dlg.onclick = (e) => e.target === dlg && close();
    dlg.onkeydown = (e) => e.key === 'Escape' && close();
    card.append(el_('h2', '', 'Document properties'), t, ok);
    dlg.append(card);
    el.append(dlg);
    ok.focus();
  };

  // Ctrl/Cmd + wheel and trackpad pinch (which browsers send as ctrl + wheel)
  let acc = 0;
  let raf = 0;
  scroller.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (!st) return;
      acc += e.deltaY;
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          const z = Math.min(STEPS[STEPS.length - 1], Math.max(STEPS[0], (scale / PX) * Math.exp(-acc / 400)));
          acc = 0;
          mode = null;
          show(z * PX);
        });
    },
    { passive: false },
  );
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && menu) return closeMenu(), moreB.focus();
    if (!(e.ctrlKey || e.metaKey) || e.target === pgIn) return;
    if (e.key === '=' || e.key === '+') step(1);
    else if (e.key === '-') step(-1);
    else if (e.key === '0') v.fit('width');
    else if (e.key === '\\') v.fit(mode === 'width' ? 'page' : 'width');
    else return;
    e.preventDefault();
  };
  el.addEventListener('keydown', key);

  let lastW = 0;
  let lastH = 0;
  const ro =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          el.classList.toggle('fpdf-narrow', el.clientWidth < 600);
          const w = scroller.clientWidth;
          const h = scroller.clientHeight;
          const moved = Math.abs(w - lastW) > 1 || (mode === 'page' && Math.abs(h - lastH) > 1);
          lastW = w;
          lastH = h;
          if (mode && st && moved) show(fitScale(mode));
        })
      : null;
  ro?.observe(el);
  ro?.observe(scroller);

  const load = (d: unknown) => {
    const n = ++run;
    prepare(d, o).then(
      (s) => {
        if (n !== run) return;
        const first = !st;
        st = s;
        name.textContent = viewerName();
        name.title = name.textContent;
        lastW = scroller.clientWidth;
        lastH = scroller.clientHeight;
        if (first) at = 0;
        thumbsFor = undefined;
        show(mode ? fitScale(mode) : scale);
        thumbs();
      },
    ).catch((e) => n === run && fail(e));
  };

  const busy = (b: HTMLButtonElement, p: Promise<void>) => {
    b.disabled = true;
    return p.finally(() => (b.disabled = false));
  };
  const v: Viewer = {
    update: (d) => load((cur = d)),
    zoomIn: () => step(1),
    zoomOut: () => step(-1),
    fit: (m = 'width') => {
      mode = m;
      if (st) show(fitScale(m), 'page');
    },
    goTo: (n) => goTo(n - 1),
    rotate: (dir = 1) => {
      rot = (rot + (dir > 0 ? 90 : 270)) % 360;
      if (!st) return;
      thumbs();
      show(mode ? fitScale(mode) : scale, 'page');
    },
    twoPage: (on) => {
      two = on;
      if (st) show(mode ? fitScale(mode) : scale, 'page');
    },
    print: () => {
      const { onPrint } = o;
      if (onPrint) {
        const filename = safeFilename(viewerName());
        return busy(printB, toBlob(cur, { ...o, filename }).then((pdf) => onPrint(pdf, filename)));
      }
      return busy(printB, st ? printState(st) : prepare(cur, o).then(printState));
    },
    download: () => busy(downB, download(cur as any, viewerName())),
    destroy: () => {
      run++;
      ro?.disconnect();
      io?.disconnect();
      tio?.disconnect();
      if (idle && typeof cancelIdleCallback === 'function') cancelIdleCallback(idle);
      for (const v of views) if (v.cv) v.cv.width = v.cv.height = 0;
      views = [];
      closeMenu();
      el.removeEventListener('keydown', key);
      el.classList.remove('fpdf-v', 'fpdf-narrow');
      el.replaceChildren();
    },
  };
  load(doc);
  return v;
};
