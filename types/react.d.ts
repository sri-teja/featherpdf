export interface PdfState {
  blob: Blob | null;
  url: string | null;
  loading: boolean;
  error: Error | null;
}

export function usePDF(o?: { document?: unknown; filename?: string }): [PdfState, (doc: unknown) => void];
export function BlobProvider(p: { document: unknown; filename?: string; children: (s: PdfState) => any }): any;
/**
 * Shows the document. `mode`: 'native' uses the browser's PDF viewer (zoom,
 * print, search); 'canvas' draws the pages with featherpdf itself (no PDF is
 * built; works on phones); 'auto' (default) picks native where browsers show
 * PDFs well and canvas elsewhere. `zoom` is the zoom canvas opens at (1 is
 * 100%); without it the page fills the width. `onPrint` takes over canvas's
 * print button: it gets the finished PDF and its file name.
 */
export function PDFViewer(p: { children: unknown; mode?: 'auto' | 'native' | 'canvas'; width?: number | string; height?: number | string; showToolbar?: boolean; zoom?: number; filename?: string; onPrint?: (pdf: Blob, filename: string) => void | Promise<void>; [k: string]: any }): any;
/** Whether this browser shows PDFs inline well (desktop browsers). */
export function canShowPdf(): boolean;
/** A link that downloads the document under `fileName`. */
export function PDFDownloadLink(p: { document: unknown; fileName?: string; children?: any; [k: string]: any }): any;
