// On-screen preview without a PDF: featherpdf lays the document out exactly as
// for the PDF and records each page as drawing steps; this paints them on
// <canvas> elements. Fonts are the same files (handed to the browser as
// FontFaces), so lines break in the same places and text sits at the same
// positions. Works where browsers can't show PDFs inline (phones).
// A separate entry, loaded only when a preview is drawn.

import { _sketch, download, type RenderOptions } from './index.ts';
import type { Face } from './face.ts';
import type { Img } from './image.ts';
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

const paint = (g: CanvasRenderingContext2D, p: SketchPage, k: number, sk: Sketch, fonts: Map<Face, string>, bms: Map<Img, ImageBitmap | null>) => {
  g.setTransform(k, 0, 0, -k, 0, p.H * k); // PDF space: y up, origin bottom left
  g.fillStyle = '#fff';
  g.fillRect(0, 0, p.W, p.H);
  g.fillStyle = g.strokeStyle = '#000';
  g.lineWidth = 1;
  g.beginPath();
  let clip = false;
  const a: any[] = [];
  for (const op of p.ops) {
    if (typeof op !== 'string') {
      text(g, op, fonts);
      continue;
    }
    for (const m of op.matchAll(TOK)) {
      const t = m[0];
      const n = +t;
      if (t[0] === '[' || t[0] === '/' || n === n) {
        a.push(t[0] === '[' ? t.slice(1, -1).trim().split(/\s+/).filter(Boolean).map(Number) : t[0] === '/' ? t.slice(1) : n);
        continue;
      }
      switch (t) {
        case 'q': g.save(); break;
        case 'Q': g.restore(); break;
        case 'cm': g.transform(a[0], a[1], a[2], a[3], a[4], a[5]); break;
        case 're': g.rect(a[0], a[1], a[2], a[3]); break;
        case 'm': g.moveTo(a[0], a[1]); break;
        case 'l': g.lineTo(a[0], a[1]); break;
        case 'c': g.bezierCurveTo(a[0], a[1], a[2], a[3], a[4], a[5]); break;
        case 'h': g.closePath(); break;
        case 'f': g.fill(); g.beginPath(); break;
        case 'S': g.stroke(); g.beginPath(); break;
        case 'W': clip = true; break;
        case 'n': if (clip) g.clip(); clip = false; g.beginPath(); break;
        case 'g': g.fillStyle = rgb([a[0], a[0], a[0]]); break;
        case 'rg': g.fillStyle = rgb(a); break;
        case 'G': g.strokeStyle = rgb([a[0], a[0], a[0]]); break;
        case 'RG': g.strokeStyle = rgb(a); break;
        case 'w': g.lineWidth = a[0]; break;
        case 'd': g.setLineDash(a[0]); g.lineDashOffset = a[1]; break;
        case 'gs': g.globalAlpha = sk.gs.get(a[0]) ?? 1; break;
        case 'Do': {
          const bm = bms.get(sk.imgs.get(a[0])!);
          if (bm) {
            // the image fills the unit square of the current transform, first row at the top
            g.save();
            g.transform(1, 0, 0, -1, 0, 1);
            g.drawImage(bm, 0, 0, 1, 1);
            g.restore();
          }
        }
      }
      a.length = 0;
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
  if (t.ls) (g as any).letterSpacing = t.ls + 'px';
  g.fillText(t.t, 0, 0);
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
  '.fpdf-text span{position:absolute;white-space:pre;transform-origin:0 0;cursor:text}' +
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

const pageDiv = (st: State, p: SketchPage, cssW: number, g: CanvasRenderingContext2D, ratio = st.ratio): HTMLDivElement => {
  const { sk, fonts, bms } = st;
  const s = cssW / p.W; // CSS px per point
  const page = document.createElement('div');
  page.style.cssText = `position:relative;width:${cssW}px;height:${(cssW * p.H) / p.W}px`;
  const c = canvas(p, cssW, ratio, sk, fonts, bms);
  c.style.display = 'block';
  const layer = document.createElement('div');
  layer.className = 'fpdf-text';
  for (const op of p.ops) {
    if (typeof op === 'string') continue;
    const span = document.createElement('span');
    const px = op.size * s;
    const font = fonts.get(op.f)!.replace('{size}', String(px));
    span.textContent = op.a ? op.t + ' ' : op.t;
    span.style.font = font;
    span.style.lineHeight = '1';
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
  page.append(c, layer);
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
}

export interface Viewer {
  /** show another document (or the same one, changed) */
  update(doc: unknown): void;
  zoomIn(): void;
  zoomOut(): void;
  /** zoom so the widest page fills the width */
  fit(): void;
  print(): Promise<void>;
  download(): Promise<void>;
  destroy(): void;
}

const ICON: Record<string, string> = {
  out: '<path d="M5 12h14"/>',
  in: '<path d="M5 12h14M12 5v14"/>',
  fit: '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
  down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  print: '<path d="M7 9V4h10v5M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2"/><path d="M7 14h10v6H7z"/>',
};
const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const PX = 96 / 72; // 100% = the page's real size on screen

const BAR_STYLE =
  '.fpdf-bar{display:flex;align-items:center;gap:2px;height:40px;padding:0 8px;flex:none;background:#fff;border-bottom:1px solid #ddd;color:#333;font:13px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums;user-select:none;-webkit-user-select:none}' +
  '.fpdf-bar button{display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:6px;background:none;color:inherit;cursor:pointer}' +
  '.fpdf-bar button:hover{background:#f0f0f0}.fpdf-bar button:disabled{opacity:.4;cursor:default;background:none}' +
  '.fpdf-bar button:focus-visible{outline:2px solid #2563eb;outline-offset:-2px}' +
  '.fpdf-bar svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}' +
  '.fpdf-bar .z{min-width:46px;text-align:center}.fpdf-bar .sp{flex:1}.fpdf-bar .sep{width:1px;height:20px;background:#ddd;margin:0 6px}';

/**
 * A complete viewer in `el`: pages drawn by featherpdf with selectable text,
 * and a toolbar with page number, zoom, fit to width, download and print.
 * Ctrl/Cmd + wheel, trackpad pinch and Ctrl/Cmd +, -, 0 zoom too.
 */
export const mountViewer = (el: HTMLElement, doc: unknown, o: ViewerOptions = {}): Viewer => {
  style();
  if (!document.getElementById('fpdf-bar-style')) {
    const st = document.createElement('style');
    st.id = 'fpdf-bar-style';
    st.textContent = BAR_STYLE;
    document.head.appendChild(st);
  }
  const g = document.createElement('canvas').getContext('2d')!;
  const btn = (k: string, label: string, on: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = b.ariaLabel = label;
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
    b.onclick = on;
    return b;
  };
  const div = (cls: string) => Object.assign(document.createElement('div'), { className: cls });

  el.style.display = 'flex';
  el.style.flexDirection = 'column';
  el.style.overflow = 'hidden';
  const scroller = div('fpdf-scroll');
  scroller.tabIndex = 0;
  scroller.style.cssText = 'position:relative;flex:1;min-height:0;overflow:auto;outline:none;background:#e8e8e8';
  const sheet = div('fpdf-sheet');
  sheet.style.cssText = 'width:max-content;min-width:100%;padding:12px;box-sizing:border-box';
  scroller.append(sheet);

  const pageNo = div('n');
  const zoom = div('z');
  const outB = btn('out', 'Zoom out', () => step(-1));
  const inB = btn('in', 'Zoom in', () => step(1));
  const downB = btn('down', 'Download', () => void v.download());
  const printB = btn('print', 'Print', () => void v.print());
  if (o.toolbar !== false) {
    const bar = div('fpdf-bar');
    bar.setAttribute('role', 'toolbar');
    bar.append(pageNo, div('sp'), outB, zoom, inB, btn('fit', 'Fit to width', () => v.fit()), div('sp'), downB, printB);
    el.replaceChildren(bar, scroller);
  } else el.replaceChildren(scroller);

  let cur = doc;
  let st: State | undefined;
  let scale = 0; // CSS px per point
  let fitting = true;
  let run = 0;
  let pages: HTMLDivElement[] = [];

  const fitScale = () => {
    const w = Math.max(...st!.sk.pages.map((p) => p.W));
    return Math.max(0.1, (scroller.clientWidth - 24) / w);
  };
  const show = (next: number) => {
    if (!st) return;
    // keep the point at the middle of the view where it is
    const fx = (scroller.scrollLeft + scroller.clientWidth / 2) / (scroller.scrollWidth || 1);
    const fy = (scroller.scrollTop + scroller.clientHeight / 2) / (scroller.scrollHeight || 1);
    const was = pages.length;
    scale = next;
    pages = st.sk.pages.map((p) => {
      const d = pageDiv(st!, p, p.W * scale, g);
      d.style.cssText += ';margin:0 auto 12px;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.2)';
      return d;
    });
    sheet.replaceChildren(...pages);
    if (was) {
      scroller.scrollLeft = fx * scroller.scrollWidth - scroller.clientWidth / 2;
      scroller.scrollTop = fy * scroller.scrollHeight - scroller.clientHeight / 2;
    }
    const pct = Math.round((scale / PX) * 100);
    zoom.textContent = pct + '%';
    outB.disabled = scale / PX <= STEPS[0] + 1e-3;
    inB.disabled = scale / PX >= STEPS[STEPS.length - 1] - 1e-3;
    onScroll();
  };
  const step = (dir: number) => {
    if (!st) return;
    const z = scale / PX;
    const next = dir > 0 ? STEPS.find((s) => s > z + 1e-3) : [...STEPS].reverse().find((s) => s < z - 1e-3);
    if (next) (fitting = false), show(next * PX);
  };
  const onScroll = () => {
    if (!pages.length) return (pageNo.textContent = '');
    const y = scroller.scrollTop + scroller.clientHeight / 3;
    let i = 0;
    while (i < pages.length - 1 && pages[i].offsetTop + pages[i].offsetHeight < y) i++;
    pageNo.textContent = `${i + 1} / ${pages.length}`;
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });

  // Ctrl/Cmd + wheel and trackpad pinch (which browsers send as ctrl + wheel)
  let acc = 0;
  let raf = 0;
  const wheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    if (!st) return;
    acc += e.deltaY;
    if (!raf)
      raf = requestAnimationFrame(() => {
        raf = 0;
        const z = Math.min(STEPS[STEPS.length - 1], Math.max(STEPS[0], (scale / PX) * Math.exp(-acc / 400)));
        acc = 0;
        fitting = false;
        show(z * PX);
      });
  };
  scroller.addEventListener('wheel', wheel, { passive: false });
  const key = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key === '=' || e.key === '+') step(1);
    else if (e.key === '-') step(-1);
    else if (e.key === '0') v.fit();
    else return;
    e.preventDefault();
  };
  el.addEventListener('keydown', key);

  let lastW = 0;
  const ro = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => {
        const w = scroller.clientWidth;
        if (fitting && st && Math.abs(w - lastW) > 1) (lastW = w), show(fitScale());
      })
    : null;
  ro?.observe(scroller);

  const load = (d: unknown) => {
    const n = ++run;
    prepare(d, o).then((s) => {
      if (n !== run) return;
      st = s;
      lastW = scroller.clientWidth;
      show(fitting ? fitScale() : scale);
    }, (e) => console.error(e));
  };

  const busy = (b: HTMLButtonElement, p: Promise<void>) => {
    b.disabled = true;
    return p.finally(() => (b.disabled = false));
  };
  const v: Viewer = {
    update: (d) => load((cur = d)),
    zoomIn: () => step(1),
    zoomOut: () => step(-1),
    fit: () => {
      fitting = true;
      if (st) show(fitScale());
    },
    print: () => busy(printB, st ? printState(st) : prepare(cur, o).then(printState)),
    download: () => busy(downB, download(cur as any, o.filename)),
    destroy: () => {
      run++;
      ro?.disconnect();
      el.removeEventListener('keydown', key);
      el.replaceChildren();
    },
  };
  load(doc);
  return v;
};
