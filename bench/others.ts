// The benchmark document written for pdfmake and for jsPDF + jspdf-autotable,
// as close to the JSX version as each library allows.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';

const require = createRequire(import.meta.url);
const pdfmake = require('pdfmake');

const logo = readFileSync(new URL('./fixtures/logo.png', import.meta.url));
const photo = readFileSync(new URL('./fixtures/photo.jpg', import.meta.url));
const logoUrl = 'data:image/png;base64,' + logo.toString('base64');
const photoUrl = 'data:image/jpeg;base64,' + photo.toString('base64');

const line = (i: number) => [String(i + 1), `Product line ${i + 1}: hand-finished oak shelf, ${20 + (i % 7) * 5} cm`, String(1 + (i % 4)), `$${(12.5 + i * 3.25).toFixed(2)}`, `$${((12.5 + i * 3.25) * (1 + (i % 4))).toFixed(2)}`];
const ADDR = '221B Example Street, London NW1 6XE, United Kingdom';

// pdfmake ------------------------------------------------------------------

export const setupPdfmake = (font?: string, bold?: string) => {
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setFonts({
    Helvetica: { normal: 'Helvetica', bold: 'Helvetica-Bold', italics: 'Helvetica-Oblique', bolditalics: 'Helvetica-BoldOblique' },
    ...(font ? { Body: { normal: font, bold: bold, italics: font, bolditalics: bold } } : {}),
  });
};

export const pdfmakeDoc = (rows: number, font: string) => ({
  pageSize: 'A4',
  pageMargins: [40, 40, 40, 50],
  info: { title: 'Order summary' },
  defaultStyle: { font, fontSize: 10, color: '#141414' },
  footer: (page: number, pages: number) => ({ text: `Page ${page} of ${pages}`, alignment: 'center', fontSize: 8, color: '#6b6b6b', margin: [0, 20, 0, 0] }),
  content: [
    { columns: [{ image: logoUrl, width: 120, height: 40 }, { stack: [{ text: 'Order summary', fontSize: 22, bold: true }, { text: 'No. 2026-00412 · 14 Dec 2026', color: '#6b6b6b' }], alignment: 'right' }], margin: [0, 0, 0, 24] },
    {
      columns: ['From', 'To'].map((t) => ({
        table: { widths: ['*'], body: [[{ stack: [{ text: t.toUpperCase(), fontSize: 8, color: '#6b6b6b' }, { text: t === 'From' ? 'Oak & Iron Workshop Ltd' : 'Ms. Jane Doe', bold: true, margin: [0, 4, 0, 0] }, ADDR], fillColor: '#f5f4f0', margin: [8, 8, 8, 8] }]] },
        layout: 'noBorders',
      })),
      columnGap: 16,
      margin: [0, 0, 0, 20],
    },
    {
      table: {
        headerRows: 1,
        widths: [24, '*', 70, 70, 70],
        body: [
          ['#', 'ITEM', 'QTY', 'PRICE', 'AMOUNT'].map((t, i) => ({ text: t, fontSize: 8, color: '#6b6b6b', alignment: i > 1 ? 'right' : 'left' })),
          ...Array.from({ length: rows }, (_, i) => line(i).map((t, k) => ({ text: t, alignment: k > 1 ? 'right' : 'left', color: k === 0 ? '#6b6b6b' : undefined }))),
        ],
      },
      layout: { hLineWidth: (i: number) => (i === 0 ? 0 : 1), vLineWidth: () => 0, hLineColor: (i: number) => (i === 1 ? '#141414' : '#e6e4de'), paddingTop: () => 5, paddingBottom: () => 5, paddingLeft: () => 0, paddingRight: () => 0 },
    },
    {
      unbreakable: true,
      margin: [295, 12, 0, 0],
      table: { widths: ['*', 'auto'], body: [['Subtotal', '$4,812.50'], ['Shipping', '$25.00'], [{ text: 'Total', bold: true, fontSize: 12 }, { text: '$4,837.50', bold: true, fontSize: 12 }]] },
      layout: 'noBorders',
    },
    { unbreakable: true, margin: [0, 24, 0, 0], stack: [{ text: 'WORKSHOP PHOTO', fontSize: 8, color: '#6b6b6b', margin: [0, 0, 0, 6] }, { image: photoUrl, width: 240, height: 160 }] },
  ],
});

export const renderPdfmake = (rows: number, font: string): Promise<Buffer> => pdfmake.createPdf(pdfmakeDoc(rows, font)).getBuffer();

// jsPDF + autotable ---------------------------------------------------------

let fontB64: [string, string] | undefined;

export const renderJspdf = (rows: number, font?: string, bold?: string): Buffer => {
  const d = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  let f = 'helvetica';
  if (font && bold) {
    fontB64 ||= [readFileSync(font).toString('base64'), readFileSync(bold).toString('base64')];
    d.addFileToVFS('body.ttf', fontB64[0]);
    d.addFileToVFS('body-bold.ttf', fontB64[1]);
    d.addFont('body.ttf', 'Body', 'normal');
    d.addFont('body-bold.ttf', 'Body', 'bold');
    f = 'Body';
  }
  d.setProperties({ title: 'Order summary' });
  const W = d.internal.pageSize.getWidth();
  d.addImage(logo, 'PNG', 40, 40, 120, 40);
  d.setFont(f, 'bold').setFontSize(22).setTextColor('#141414').text('Order summary', W - 40, 58, { align: 'right' });
  d.setFont(f, 'normal').setFontSize(10).setTextColor('#6b6b6b').text('No. 2026-00412 · 14 Dec 2026', W - 40, 74, { align: 'right' });
  const bw = (W - 80 - 16) / 2;
  ['From', 'To'].forEach((t, i) => {
    const x = 40 + i * (bw + 16);
    d.setFillColor('#f5f4f0').roundedRect(x, 104, bw, 62, 8, 8, 'F');
    d.setFontSize(8).setTextColor('#6b6b6b').setFont(f, 'normal').text(t.toUpperCase(), x + 12, 122);
    d.setFontSize(10).setTextColor('#141414').setFont(f, 'bold').text(t === 'From' ? 'Oak & Iron Workshop Ltd' : 'Ms. Jane Doe', x + 12, 138);
    d.setFont(f, 'normal').text(d.splitTextToSize(ADDR, bw - 24), x + 12, 152);
  });
  autoTable(d, {
    startY: 186,
    margin: { left: 40, right: 40, bottom: 50 },
    head: [['#', 'ITEM', 'QTY', 'PRICE', 'AMOUNT']],
    body: Array.from({ length: rows }, (_, i) => line(i)),
    theme: 'plain',
    styles: { font: f, fontSize: 10, textColor: '#141414', cellPadding: { top: 5, bottom: 5, left: 0, right: 0 }, lineColor: '#e6e4de', lineWidth: { bottom: 1 } },
    headStyles: { fontSize: 8, textColor: '#6b6b6b', fontStyle: 'normal', lineColor: '#141414' },
    columnStyles: { 0: { cellWidth: 24, textColor: '#6b6b6b' }, 2: { cellWidth: 70, halign: 'right' }, 3: { cellWidth: 70, halign: 'right' }, 4: { cellWidth: 70, halign: 'right' } },
  });
  let y = (d as any).lastAutoTable.finalY + 24;
  const H = d.internal.pageSize.getHeight();
  if (y + 60 > H - 50) (d.addPage(), (y = 40));
  [['Subtotal', '$4,812.50'], ['Shipping', '$25.00'], ['Total', '$4,837.50']].forEach(([k, v], i) => {
    d.setFont(f, k === 'Total' ? 'bold' : 'normal').setFontSize(k === 'Total' ? 12 : 10).setTextColor('#141414');
    d.text(k, W - 260, y + i * 18).text(v, W - 40, y + i * 18, { align: 'right' });
  });
  y += 70;
  if (y + 180 > H - 50) (d.addPage(), (y = 40));
  d.setFont(f, 'normal').setFontSize(8).setTextColor('#6b6b6b').text('WORKSHOP PHOTO', 40, y);
  d.addImage(photo, 'JPEG', 40, y + 8, 240, 160);
  const n = d.getNumberOfPages();
  for (let p = 1; p <= n; p++) d.setPage(p).setFontSize(8).setTextColor('#6b6b6b').text(`Page ${p} of ${n}`, W / 2, H - 24, { align: 'center' });
  return Buffer.from(d.output('arraybuffer'));
};
