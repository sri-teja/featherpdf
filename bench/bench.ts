// featherpdf vs @react-pdf/renderer on the same document, in Node.
// Run: npm run bench   (writes both PDFs to bench/out/ so you can compare them)
import React from 'react';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as RP from '@react-pdf/renderer';
import * as FP from '../src/node.ts';
import { parse } from '../test/helpers.ts';
import { renderJspdf, renderPdfmake, setupPdfmake } from './others.ts';

const h = React.createElement as any;
const logo = readFileSync(new URL('./fixtures/logo.png', import.meta.url));
const photo = readFileSync(new URL('./fixtures/photo.jpg', import.meta.url));
const FONT = ['/System/Library/Fonts/Supplemental/Arial.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'].find(existsSync);
const FONT_B = ['/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'].find(existsSync);

export const doc = (L: any, rows: number, font = FONT ? 'Body' : 'Helvetica') => {
  const { Document, Page, View, Text, Image } = L;
  const s: Record<string, any> = {
    page: { padding: 40, paddingBottom: 50, fontSize: 10, fontFamily: font, color: '#141414' },
    row: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#e6e4de', paddingVertical: 5 },
    th: { fontSize: 8, color: '#6b6b6b', textTransform: 'uppercase' },
    num: { width: 70, textAlign: 'right' },
  };
  const items = Array.from({ length: rows }, (_, i) =>
    h(View, { key: i, style: s.row, wrap: false },
      h(Text, { style: { width: 24, color: '#6b6b6b' } }, String(i + 1)),
      h(Text, { style: { flex: 1 } }, `Product line ${i + 1}: hand-finished oak shelf, ${20 + (i % 7) * 5} cm`),
      h(Text, { style: s.num }, String(1 + (i % 4))),
      h(Text, { style: s.num }, `$${(12.5 + i * 3.25).toFixed(2)}`),
      h(Text, { style: s.num }, `$${((12.5 + i * 3.25) * (1 + (i % 4))).toFixed(2)}`)));
  const bold = { fontWeight: 'bold', fontSize: 12 };
  return h(Document, { title: 'Order summary' },
    h(Page, { size: 'A4', style: s.page },
      h(View, { style: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 } },
        h(Image, { src: logo, style: { width: 120, height: 40 } }),
        h(View, { style: { alignItems: 'flex-end' } },
          h(Text, { style: { fontSize: 22, fontWeight: 'bold' } }, 'Order summary'),
          h(Text, { style: { color: '#6b6b6b' } }, 'No. 2026-00412 · 14 Dec 2026'))),
      h(View, { style: { flexDirection: 'row', gap: 16, marginBottom: 20 } },
        ['From', 'To'].map((t) => h(View, { key: t, style: { flex: 1, backgroundColor: '#f5f4f0', borderRadius: 8, padding: 12 } },
          h(Text, { style: s.th }, t),
          h(Text, { style: { fontWeight: 'bold', marginTop: 4 } }, t === 'From' ? 'Oak & Iron Workshop Ltd' : 'Ms. Jane Doe'),
          h(Text, null, '221B Example Street, London NW1 6XE, United Kingdom')))),
      h(View, { style: [s.row, { borderBottomColor: '#141414' }] },
        h(Text, { style: [s.th, { width: 24 }] }, '#'), h(Text, { style: [s.th, { flex: 1 }] }, 'Item'),
        h(Text, { style: [s.th, s.num] }, 'Qty'), h(Text, { style: [s.th, s.num] }, 'Price'), h(Text, { style: [s.th, s.num] }, 'Amount')),
      items,
      h(View, { style: { alignSelf: 'flex-end', width: 220, marginTop: 12 }, wrap: false },
        [['Subtotal', '$4,812.50'], ['Shipping', '$25.00'], ['Total', '$4,837.50']].map(([k, v]) =>
          h(View, { key: k, style: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 } },
            h(Text, { style: k === 'Total' ? bold : {} }, k), h(Text, { style: k === 'Total' ? bold : {} }, v)))),
      h(View, { style: { marginTop: 24 }, wrap: false },
        h(Text, { style: [s.th, { marginBottom: 6 }] }, 'Workshop photo'),
        h(Image, { src: photo, style: { width: 240, height: 160 } })),
      h(Text, {
        fixed: true,
        style: { position: 'absolute', bottom: 20, left: 40, right: 40, textAlign: 'center', fontSize: 8, color: '#6b6b6b' },
        render: ({ pageNumber, totalPages }: any) => `Page ${pageNumber} of ${totalPages}`,
      })));
};

if (FONT) {
  RP.Font.register({ family: 'Body', fonts: [{ src: FONT }, { src: FONT_B!, fontWeight: 'bold' }] });
  FP.Font.register({ family: 'Body', fonts: [{ src: readFileSync(FONT) }, { src: readFileSync(FONT_B!), fontWeight: 'bold' }] });
}

const median = async (f: () => Promise<unknown>, n: number) => {
  for (let i = 0; i < 3; i++) await f();
  const t: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = performance.now();
    await f();
    t.push(performance.now() - s);
  }
  return t.sort((a, b) => a - b)[t.length >> 1];
};

if (FONT) setupPdfmake(FONT, FONT_B);
else setupPdfmake();
const font = FONT ? 'Body' : 'Helvetica';

const kb = (b: Uint8Array) => (b.length / 1024).toFixed(1) + ' KB';
const ms = (t: number) => (t < 10 ? t.toFixed(1) : t.toFixed(0)) + ' ms';

if (import.meta.main) {
  mkdirSync(new URL('./out/', import.meta.url), { recursive: true });
  const out = (name: string, b: Uint8Array) => writeFileSync(new URL(`./out/${name}.pdf`, import.meta.url), b);
  console.log(`Node ${process.version}. Font: ${FONT ? 'custom TrueType, regular + bold' : 'Helvetica'}; logo PNG with transparency; 1200x800 JPEG photo. Median of 10-30 runs after warm-up.\n`);
  const speed = ['| rows | pages | react-pdf | pdfmake | jsPDF + autotable | featherpdf, first render | featherpdf, repeat render |', '|---|---|---|---|---|---|---|'];
  const size = ['| rows | react-pdf | pdfmake | jsPDF + autotable | featherpdf (images as given) | featherpdf (default: images at 300 DPI) |', '|---|---|---|---|---|---|'];
  for (const rows of [10, 40, 200]) {
    const n = rows > 100 ? 10 : 30;
    const rp = await RP.renderToBuffer(doc(RP, rows));
    const pm = await renderPdfmake(rows, font);
    const jp = renderJspdf(rows, FONT, FONT_B);
    const fp = await FP.renderToBuffer(doc(FP, rows));
    const fpRaw = await FP.renderToBuffer(doc(FP, rows), { dpi: false });
    for (const [k, b] of [['react-pdf', rp], ['pdfmake', pm], ['jspdf', jp], ['featherpdf', fp]] as const) out(`${k}-${rows}`, b);
    const tr = await median(() => RP.renderToBuffer(doc(RP, rows)), n);
    const tp = await median(() => renderPdfmake(rows, font), n);
    const tj = await median(async () => renderJspdf(rows, FONT, FONT_B), n);
    const cold = (o?: FP.RenderOptions) => median(async () => (FP.Font.clear(), FONT && FP.Font.register({ family: 'Body', fonts: [{ src: readFileSync(FONT) }, { src: readFileSync(FONT_B!), fontWeight: 'bold' }] }), FP.clearImageCache(), FP.renderToBuffer(doc(FP, rows), o)), n);
    const tn = await cold({ dpi: false });
    const tc = await cold();
    const tw = await median(() => FP.renderToBuffer(doc(FP, rows)), n);
    speed.push(`| ${rows} | ${parse(fp).pages} | ${ms(tr)} | ${ms(tp)} | ${ms(tj)} | ${ms(tn)} (+${(tc - tn).toFixed(0)} ms photo downsampling) | ${ms(tw)} |`);
    size.push(`| ${rows} | ${kb(rp)} | ${kb(pm)} | ${kb(jp)} | ${kb(fpRaw)} | ${kb(fp)} |`);
  }
  console.log('Render time\n\n' + speed.join('\n') + '\n\nFile size\n\n' + size.join('\n'));
}
