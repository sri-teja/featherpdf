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

/** An iframe preview using the browser's own PDF viewer. */
export const PDFViewer = ({ children, width = '100%', height = '100%', showToolbar = true, filename, ...rest }: Record<string, any>) => {
  const { url } = useRender(children, { filename });
  return h('iframe', { width, height, ...rest, src: url ? (showToolbar ? url : url + '#toolbar=0') : undefined, title: filename || 'PDF' });
};

/** A link that downloads the document under `fileName`; children may be a function of the render state. */
export const PDFDownloadLink = ({ document: doc, fileName, children, ...rest }: Record<string, any>) => {
  const name = safeFilename(fileName);
  const st = useRender(doc, { filename: name });
  return h('a', { ...rest, href: st.url || undefined, download: name }, typeof children === 'function' ? children(st) : children);
};
