import type { RenderOptions } from './common.js';

export interface PreviewOptions extends RenderOptions {
  /** CSS width of each page in pixels (default: the page width in points) */
  width?: number;
  /** device pixels per CSS pixel (default: window.devicePixelRatio) */
  ratio?: number;
}

/** Draw a document as one <canvas> per page, without building a PDF. */
export function toCanvases(doc: unknown, o?: PreviewOptions): Promise<HTMLCanvasElement[]>;

/**
 * Each page as a <div>: the canvas plus an invisible text layer, so text can
 * be selected, copied and found with the browser's find, and links work.
 */
export function toPages(doc: unknown, o?: PreviewOptions): Promise<HTMLDivElement[]>;

/** Print the document (its pages only, at print resolution), also where browsers can't show PDFs. */
export function printDoc(doc: unknown, o?: RenderOptions): Promise<void>;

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

/**
 * A complete viewer in `el`: pages with selectable text, and a toolbar with
 * page number, zoom, fit to width, download and print. Ctrl/Cmd + wheel,
 * trackpad pinch and Ctrl/Cmd +, -, 0 zoom too.
 */
export function mountViewer(el: HTMLElement, doc: unknown, o?: ViewerOptions): Viewer;
