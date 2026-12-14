export interface PdfState {
  blob: Blob | null;
  url: string | null;
  loading: boolean;
  error: Error | null;
}

export function usePDF(o?: { document?: unknown; filename?: string }): [PdfState, (doc: unknown) => void];
export function BlobProvider(p: { document: unknown; filename?: string; children: (s: PdfState) => any }): any;
/** An iframe preview using the browser's own PDF viewer. */
export function PDFViewer(p: { children: unknown; width?: number | string; height?: number | string; showToolbar?: boolean; filename?: string; [k: string]: any }): any;
/** A link that downloads the document under `fileName`. */
export function PDFDownloadLink(p: { document: unknown; fileName?: string; children?: any; [k: string]: any }): any;
