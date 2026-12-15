// On-screen preview without a PDF: featherpdf lays the document out exactly as
// for the PDF and records each page as drawing steps; this paints them on
// <canvas> elements. Fonts are the same files (handed to the browser as
// FontFaces), so lines break in the same places and text sits at the same
// positions. Works where browsers can't show PDFs inline (phones).
// A separate entry, loaded only when a preview is drawn.

import { _sketch, type RenderOptions } from './index.ts';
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
  g.save();
  g.translate(t.x, t.y);
  g.scale(1, -1);
  g.font = fonts.get(t.f)!.replace('{size}', String(t.size));
  g.fillStyle = rgb(t.c);
  if (t.ls) (g as any).letterSpacing = t.ls + 'px';
  g.fillText(t.t, 0, 0);
  g.restore();
};

/**
 * Draw `doc` as one <canvas> per page, without building a PDF. Each canvas
 * is `width` CSS pixels wide and sharp on high-density screens.
 */
export const toCanvases = async (doc: unknown, o: PreviewOptions = {}): Promise<HTMLCanvasElement[]> => {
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
  return sk.pages.map((p) => {
    const cssW = o.width || p.W;
    const k = (cssW / p.W) * ratio;
    const c = document.createElement('canvas');
    c.width = Math.round(p.W * k);
    c.height = Math.round(p.H * k);
    c.style.width = cssW + 'px';
    c.style.height = (cssW * p.H) / p.W + 'px';
    paint(c.getContext('2d')!, p, k, sk, fonts, bms);
    return c;
  });
};
