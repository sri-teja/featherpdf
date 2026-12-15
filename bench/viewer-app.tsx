// Manual check of PDFViewer: canvas preview next to the browser's own viewer.
// 1. Copy any Unicode .ttf with Devanagari and Arabic to bench/out/uni.ttf
// 2. npx esbuild bench/viewer-app.tsx --bundle --format=esm --splitting --outdir=bench/out/app \
//      --define:process.env.NODE_ENV='"production"' --external:harfbuzzjs
// 3. Serve the repo folder and open bench/viewer.html (?only=canvas|native|auto for one viewer).
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Document, enableShaping, Font, Image, Link, Page, Text, toBlob, View } from '../src/index.ts';
import { mountViewer, toCanvases, toPages } from '../src/preview.ts';
import { PDFViewer } from '../src/react.ts';
import { rupee } from '../src/rupee.ts';

Font.register(rupee);
Font.register({ family: 'Uni', src: 'out/uni.ttf' });
enableShaping(() => import('harfbuzzjs'));

const h = React.createElement as any;
const N = +(new URLSearchParams(location.search).get('rows') || 34);
const rows = Array.from({ length: N }, (_, i) =>
  h(View, { key: i, style: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#e6e4de', paddingVertical: 5 } },
    h(Text, { style: { flex: 1 } }, `Product line ${i + 1}: hand-finished oak shelf`),
    h(Text, { style: { width: 80, textAlign: 'right', fontFamily: ['Helvetica', 'Rupee'] } }, `₹${(12.5 + i * 3.25).toFixed(2)}`)));
const doc = h(Document, { title: 'Preview check', author: 'featherpdf tests', subject: 'Viewer check' },
  h(Page, { style: { padding: 40, fontSize: 10 } },
    h(View, { style: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 } },
      h(Image, { src: 'fixtures/logo.png', style: { width: 120, height: 40 } }),
      h(Text, { style: { fontSize: 22, fontWeight: 'bold' } }, 'Order summary')),
    h(View, { style: { backgroundColor: '#f5f4f0', borderRadius: 8, padding: 10, marginBottom: 12, opacity: 0.9 } },
      h(Text, { style: { fontFamily: 'Uni', fontSize: 12 } }, 'ग्राहक: शुक्रिया, कृपया भुगतान करें'),
      h(Text, { style: { fontFamily: ['Uni', 'Helvetica'], fontSize: 12, marginTop: 4 } }, 'المبلغ الإجمالي 1,234.50 شكرا لك'),
      h(Text, { style: { marginTop: 4, color: '#1a5', textDecoration: 'underline' } }, 'Underlined green text, ', h(Text, { style: { fontStyle: 'italic' } }, 'italic'), ' and ', h(Text, { style: { fontWeight: 'bold' } }, 'bold'), '.'),
      h(Text, { style: { marginTop: 4 } }, 'Docs: ', h(Link, { src: 'https://example.com/docs' }, 'example.com/docs'))),
    h(View, { style: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 } },
      ...['wrap', 'tags', 'across', 'lines', 'in', 'a', 'row', 'with', 'dashed', 'borders'].map((t) =>
        h(Text, { key: t, style: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#888', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 } }, t))),
    ...rows,
    h(Image, { src: 'fixtures/photo.jpg', style: { width: 240, height: 160, marginTop: 16, objectFit: 'cover' } }),
    h(Text, { fixed: true, style: { position: 'absolute', bottom: 20, left: 0, right: 0, textAlign: 'center', fontSize: 8, color: '#666' }, render: ({ pageNumber, totalPages }: any) => `Page ${pageNumber} of ${totalPages}` })));

const only = new URLSearchParams(location.search).get('only');
const App = () =>
  only
    ? h(PDFViewer, { mode: only, filename: 'order-summary.pdf', style: { width: '100%', height: '96vh', border: 0 } }, doc)
    : h('div', { style: { display: 'flex', gap: 16, height: '92vh' } },
    h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column' } }, h('b', null, 'canvas'), h(PDFViewer, { mode: 'canvas', style: { flex: 1 } }, doc)),
    h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column' } }, h('b', null, 'native'), h(PDFViewer, { mode: 'native', style: { flex: 1, border: 0 } }, doc)));

(window as any).__t = { toCanvases, toPages, toBlob, doc, mountViewer };
createRoot(document.getElementById('app')!).render(h(App));
