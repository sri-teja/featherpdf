import type { RenderOptions } from './common.js';

export interface PreviewOptions extends RenderOptions {
  /** CSS width of each page in pixels (default: the page width in points) */
  width?: number;
  /** device pixels per CSS pixel (default: window.devicePixelRatio) */
  ratio?: number;
}

/** Draw a document as one <canvas> per page, without building a PDF. */
export function toCanvases(doc: unknown, o?: PreviewOptions): Promise<HTMLCanvasElement[]>;
