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

const NativeView = ({ doc, width, height, showToolbar, filename, ...rest }: Record<string, any>) => {
  const { url } = useRender(doc, { filename });
  return h('iframe', { width, height, ...rest, src: url ? (showToolbar ? url : url + '#toolbar=0') : undefined, title: filename || 'PDF' });
};

/** Pages drawn by featherpdf itself on canvases: no PDF is built, works on phones. */
const CanvasView = ({ doc, width, height, style, filename, showToolbar, ...rest }: Record<string, any>) => {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || !doc) return;
    let live = true;
    let drawn = 0;
    let n = 0;
    const paint = () => {
      const w = Math.floor(el.clientWidth) - 24;
      if (w <= 0 || Math.abs(w - drawn) < 2) return;
      drawn = w;
      const run = ++n;
      import('./preview.ts')
        .then((m) => m.toCanvases(doc, { width: w, filename }))
        .then((cs) => {
          if (!live || run !== n) return;
          for (const c of cs) c.style.cssText += ';display:block;margin:0 auto 12px;box-shadow:0 1px 3px rgba(0,0,0,.2)';
          el.replaceChildren(...cs);
        }, (e) => console.error(e));
    };
    paint();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(paint) : null;
    ro?.observe(el);
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, [doc]);
  return h('div', { ...rest, ref, role: 'document', style: { width, height, overflow: 'auto', background: '#e8e8e8', padding: 12, boxSizing: 'border-box', ...style } });
};

/**
 * Shows the document. `mode`: 'native' uses the browser's PDF viewer (zoom,
 * print, search); 'canvas' draws the pages with featherpdf itself; 'auto'
 * (default) picks native where browsers show PDFs well and canvas elsewhere.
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
