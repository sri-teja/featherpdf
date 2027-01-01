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
  /** zoom to open at, 1 is 100%; a page too wide for the viewer is shrunk to fit (default: fit to width) */
  zoom?: number;
  /**
   * prints instead of the viewer: gets the finished PDF and its file name. For apps whose
   * window.print() can't print the page, such as desktop shells that replace it.
   */
  onPrint?: (pdf: Blob, filename: string) => void | Promise<void>;
}

export type FitMode = 'width' | 'page';

export interface Viewer {
  /** show another document (or the same one, changed) */
  update(doc: unknown): void;
  zoomIn(): void;
  zoomOut(): void;
  /** zoom so the widest page fills the width ('width', default), or so whole pages fit ('page') */
  fit(mode?: FitMode): void;
  /** scroll to a page, counted from 1 */
  goTo(page: number): void;
  /** turn the pages a quarter turn clockwise (1, default) or counterclockwise (-1) */
  rotate(dir?: 1 | -1): void;
  /** show pages side by side in pairs */
  twoPage(on: boolean): void;
  print(): Promise<void>;
  download(): Promise<void>;
  destroy(): void;
}

/**
 * A complete viewer in `el`: pages with selectable text, and a toolbar like a
 * browser's PDF viewer: thumbnails, file name, page number to jump to, zoom,
 * fit to width or page, rotate, download, print, and a menu with two-page view
 * and document properties. Ctrl/Cmd + wheel, trackpad pinch and Ctrl/Cmd +, -,
 * 0 zoom too; Ctrl/Cmd + \ switches the fit.
 */
export function mountViewer(el: HTMLElement, doc: unknown, o?: ViewerOptions): Viewer;
