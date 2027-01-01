// React components for web apps: preview, download link, blob provider and
// usePDF, with react-pdf's names and props. A separate entry
// (featherpdf/react) so apps that only call toBlob() never load it.

import * as React from 'react';
import { safeFilename, toBlob, type RenderOptions } from './index.ts';

const h = React.createElement;

export interface PdfState {
  blob: Blob | null;
  url: string | null;
  loading: boolean;
  error: Error | null;
}

const useRender = (doc: unknown, opts?: RenderOptions): PdfState => {
  const [st, set] = React.useState<PdfState>({ blob: null, url: null, loading: !!doc, error: null });
  React.useEffect(() => {
    if (!doc) return;
    let live = true;
    let url: string | null = null;
    set((s) => (s.loading ? s : { ...s, loading: true }));
    toBlob(doc, opts).then(
      (blob) => live && set({ blob, url: (url = URL.createObjectURL(blob)), loading: false, error: null }),
      (error) => live && set({ blob: null, url: null, loading: false, error }),
    );
    return () => {
      live = false;
      // keep the old URL a moment so a viewer swapping documents doesn't flash
      if (url) setTimeout(URL.revokeObjectURL, 10000, url);
    };
  }, [doc]);
  return st;
};

/** `const [instance, update] = usePDF({ document: <Doc /> })` */
export const usePDF = (o: { document?: unknown; filename?: string } = {}): [PdfState, (doc: unknown) => void] => {
  const [doc, update] = React.useState<unknown>(o.document);
  return [useRender(doc, { filename: o.filename }), update];
};

export const BlobProvider = (p: { document: unknown; filename?: string; children: (s: PdfState) => any }) =>
  p.children(useRender(p.document, { filename: p.filename }));

/**
 * Browsers that show PDFs inline well: desktop Chrome, Edge, Firefox and Safari.
 * Phones and tablets either offer a download instead or show only the first page.
 */
export const canShowPdf = (): boolean =>
  typeof navigator !== 'undefined' &&
  (navigator as any).pdfViewerEnabled === true &&
  !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) &&
  !(navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)); // iPadOS reports a Mac

const NativeView = ({ doc, width, height, showToolbar, filename, onError, zoom: _, onPrint: _print, ...rest }: Record<string, any>) => {
  const { url, error } = useRender(doc, { filename });
  React.useEffect(() => void (error && (onError || console.error)(error)), [error]);
  return h('iframe', { width, height, ...rest, src: url ? (showToolbar ? url : url + '#toolbar=0') : undefined, title: filename || 'PDF' });
};

/** Pages drawn by featherpdf itself, with its own toolbar: no PDF is built, works on phones. */
const CanvasView = ({ doc, width, height, style, filename, showToolbar, zoom, onError, onPrint, ...rest }: Record<string, any>) => {
  const ref = React.useRef<HTMLDivElement>(null);
  const view = React.useRef<Promise<import('./preview.ts').Viewer | undefined> | undefined>(undefined);
  const report = React.useRef(onError);
  report.current = onError;
  const printer = React.useRef(onPrint);
  printer.current = onPrint;
  const ownPrint = !!onPrint;
  React.useEffect(() => {
    const el = ref.current!;
    let live = true;
    const fail = (e: unknown) => (report.current || console.error)(e);
    view.current = import('./preview.ts').then((m) => (live ? m.mountViewer(el, doc, {
      filename, toolbar: showToolbar, zoom, onError: fail,
      // through the ref, so a new function on each render doesn't mount the viewer again
      onPrint: ownPrint ? (pdf, name) => printer.current(pdf, name) : undefined,
    }) : undefined));
    view.current.catch((e) => live && fail(e));
    return () => {
      live = false;
      view.current?.then((v) => v?.destroy());
    };
  }, [showToolbar, filename, zoom, ownPrint]);
  const first = React.useRef(true);
  React.useEffect(() => {
    if (first.current) return void (first.current = false);
    view.current?.then((v) => v?.update(doc));
  }, [doc]);
  return h('div', { ...rest, ref, role: 'document', style: { width, height, background: '#282828', ...style } });
};

/**
 * Shows the document. `mode`: 'native' uses the browser's PDF viewer (zoom,
 * print, search); 'canvas' draws the pages with featherpdf itself; 'auto'
 * (default) picks native where browsers show PDFs well and canvas elsewhere.
 * `zoom` is the zoom canvas opens at (1 is 100%); without it the page fills the width.
 * `onPrint` takes over canvas's print button: it gets the finished PDF and its file name.
 */
export const PDFViewer = ({ children, mode = 'auto', width = '100%', height = '100%', showToolbar = true, ...rest }: Record<string, any>) => {
  const [native] = React.useState(() => mode === 'native' || (mode === 'auto' && canShowPdf()));
  return h(native ? NativeView : CanvasView, { doc: children, width, height, showToolbar, ...rest });
};

/** A link that downloads the document under `fileName`; children may be a function of the render state. */
export const PDFDownloadLink = ({ document: doc, fileName, children, ...rest }: Record<string, any>) => {
  const name = safeFilename(fileName);
  const st = useRender(doc, { filename: name });
  return h('a', { ...rest, href: st.url || undefined, download: name }, typeof children === 'function' ? children(st) : children);
};
