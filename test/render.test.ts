import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createServer } from 'node:http';
import React from 'react';
import { clearImageCache, contentDisposition, Document, enableHooks, Font, Image, Link, Page, renderSync, renderToBuffer, safeFilename, sendPdf, Text, View } from '../src/node.ts';
import { png } from '../scripts/fixtures.ts';
import { h, parse } from './helpers.ts';

const hasPoppler = (() => {
  try {
    execFileSync('pdftotext', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const textOf = (pdf: Uint8Array) => execFileSync('pdftotext', ['-layout', '-', '-'], { input: pdf }).toString();

const rows = (n: number) => Array.from({ length: n }, (_, i) => h(View, { style: { flexDirection: 'row', paddingVertical: 4 } }, h(Text, { style: { flex: 1 } }, `Row ${i + 1}`), h(Text, null, `${i}`)));

test('writes a well-formed PDF 1.5 file with object and xref streams', () => {
  const pdf = renderSync(h(Document, { title: 'Hello' }, h(Page, null, h(Text, null, 'Hello world'))));
  const p = parse(pdf);
  assert.equal(p.pages, 1);
  assert.match(p.all, /\/Title\(Hello\)/);
  assert.match(p.all, /DisplayDocTitle true/);
  assert.match(p.all, /\(Hello world\)Tj/);
  assert.ok(pdf.length < 1200, `tiny file, got ${pdf.length} bytes`);
});

test('same input gives the same bytes', () => {
  const doc = () => h(Document, null, h(Page, null, ...rows(30)));
  assert.deepEqual(renderSync(doc()), renderSync(doc()));
});

test('paginates, repeats fixed elements and fills page numbers', () => {
  const doc = h(Document, null,
    h(Page, { style: { padding: 30 } },
      h(Text, { fixed: true }, 'HEADER'),
      ...rows(120),
      h(Text, { fixed: true, render: ({ pageNumber, totalPages }: any) => `Page ${pageNumber}/${totalPages}` })));
  const pdf = renderSync(doc);
  const p = parse(pdf);
  assert.ok(p.pages >= 3, `pages: ${p.pages}`);
  assert.equal((p.all.match(/\(HEADER\)Tj/g) || []).length, p.pages);
  assert.match(p.all, new RegExp(`\\(Page ${p.pages}/${p.pages}\\)Tj`));
  if (hasPoppler) {
    const t = textOf(pdf);
    for (let i = 1; i <= 120; i++) assert.ok(t.includes(`Row ${i} `), `row ${i} present`);
  }
});

test('break starts a new page; wrap={false} keeps a block together', () => {
  const p = parse(renderSync(h(Document, null, h(Page, null, h(Text, null, 'one'), h(Text, { break: true }, 'two')))));
  assert.equal(p.pages, 2);
  const tall = h(View, { wrap: false, style: { height: 300 } }, h(Text, null, 'block'));
  const q = parse(renderSync(h(Document, null, h(Page, { size: [300, 400] }, h(View, { style: { height: 200 } }), tall))));
  assert.equal(q.pages, 2);
});

test('long text wraps and splits across pages by lines', { skip: !hasPoppler }, () => {
  const words = Array.from({ length: 1500 }, (_, i) => `word${i}`).join(' ');
  const pdf = renderSync(h(Document, null, h(Page, { style: { padding: 40 } }, h(Text, null, words))));
  assert.ok(parse(pdf).pages >= 3);
  const t = textOf(pdf).replace(/\s+/g, ' ');
  assert.ok(t.includes('word0 word1') && t.includes('word1499'));
});

test('PNG: opaque data is copied, transparency becomes a soft mask, duplicates are stored once', () => {
  const opaque = png(20, 10, 3, (x) => [x * 10, 0, 0]);
  const alpha = png(20, 10, 4, (x) => [0, 128, 0, x * 12]);
  const solid = png(20, 10, 4, () => [10, 20, 30, 255]);
  const grey = png(20, 10, 4, (x) => [x, x, x, 100]);
  const doc = h(Document, null, h(Page, null,
    h(Image, { src: opaque, style: { width: 40 } }), h(Image, { src: Buffer.from(opaque), style: { width: 40 } }),
    h(Image, { src: alpha, style: { width: 40 } }), h(Image, { src: solid, style: { width: 40 } }), h(Image, { src: grey, style: { width: 40 } })));
  const p = parse(renderSync(doc));
  const imgs = [...p.objs.values()].filter((o) => o.includes('/Subtype/Image'));
  // opaque (stored once) + alpha colour & mask + solid (mask dropped) + grey colour & mask
  assert.equal(imgs.filter((o) => !o.includes('/SMask') && /\/Width 20/.test(o) && o.includes('/DeviceRGB')).length, 2);
  assert.equal(imgs.filter((o) => o.includes('/SMask')).length, 2);
  assert.ok(imgs.some((o) => o.includes('/SMask') && o.includes('/DeviceGray/BitsPerComponent 8/DecodeParms<</Predictor 15/Colors 1')), 'grey RGBA stored as one channel');
});

test('JPEG metadata (EXIF, comments) is stripped without re-encoding', () => {
  const jpg = readFileSync(new URL('../bench/fixtures/photo.jpg', import.meta.url));
  const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0x10, 0x02]), Buffer.from('Exif\0\0'), Buffer.alloc(4090, 7)]);
  const com = Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0x08]), Buffer.from('hello!')]);
  const fat = Buffer.concat([jpg.subarray(0, 2), exif, com, jpg.subarray(2)]);
  const p = parse(renderSync(h(Document, null, h(Page, null, h(Image, { src: fat, style: { width: 100 } })))));
  const id = [...p.objs].find(([, o]) => o.includes('/DCTDecode'))![0];
  const data = p.streams.get(id)!;
  assert.ok(data.length <= jpg.length, `${data.length} <= ${jpg.length}`);
  assert.ok(!data.includes(Buffer.from('Exif')) && !data.includes(Buffer.from('hello!')));
  assert.ok(data.subarray(data.length - 1000).equals(jpg.subarray(jpg.length - 1000)), 'scan data untouched');
});

test('a broken image is skipped, not fatal', async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const pdf = await renderToBuffer(h(Document, null, h(Page, null, h(Image, { src: new Uint8Array([1, 2, 3]) }), h(Text, null, 'still here'))));
    assert.match(parse(pdf).all, /still here/);
  } finally {
    console.warn = warn;
  }
});

const FONT = ['/System/Library/Fonts/Supplemental/Arial.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/Library/Fonts/Arial.ttf'].find(existsSync);

test('custom TrueType font is subset to the glyphs used', { skip: !FONT }, () => {
  Font.register({ family: 'T', src: readFileSync(FONT!) });
  const pdf = renderSync(h(Document, null, h(Page, null, h(Text, { style: { fontFamily: 'T' } }, 'Ünïcödé €£ — ok'))));
  const p = parse(pdf);
  assert.match(p.all, /\/CIDFontType2/);
  assert.match(p.all, /\/ToUnicode/);
  assert.ok(pdf.length < 12000, `subset is small: ${pdf.length}`);
  if (hasPoppler) assert.match(textOf(pdf), /Ünïcödé €£ — ok/);
  Font.clear();
});

test('unregistered font family fails clearly', () => {
  assert.throws(() => renderSync(h(Document, null, h(Page, null, h(Text, { style: { fontFamily: 'Nope' } }, 'x')))), /font family "Nope" is not registered/);
});

test('links become URI annotations', () => {
  const p = parse(renderSync(h(Document, null, h(Page, null, h(Link, { src: 'https://example.com/a(b)' }, h(Text, null, 'go')), h(Text, null, 'see ', h(Link, { src: 'https://x.dev' }, 'x'))))));
  assert.match(p.all, /\/URI\(https:\/\/example.com\/a\\\(b\\\)\)/);
  assert.match(p.all, /\/URI\(https:\/\/x.dev\)/);
});

test('React elements, context and hooks', () => {
  const Ctx = React.createContext('default');
  const Item = ({ n }: { n: number }) => {
    const label = React.useMemo(() => `item-${n}`, [n]);
    const v = React.useContext(Ctx);
    return React.createElement(Text, null, `${label}:${v}`);
  };
  enableHooks(React);
  const el = React.createElement(Document as any, null,
    React.createElement(Page as any, null,
      React.createElement(Ctx.Provider, { value: 'ctx' }, [1, 2].map((n) => React.createElement(Item, { key: n, n }))),
      React.createElement(React.Fragment, null, React.createElement(Text as any, null, 'frag'))));
  const p = parse(renderSync(el));
  assert.match(p.all, /\(item-1:ctx\)Tj/);
  assert.match(p.all, /\(item-2:ctx\)Tj/);
  assert.match(p.all, /\(frag\)Tj/);
});

test('filenames: safe everywhere, always .pdf, exact UTF-8 in headers', () => {
  assert.equal(safeFilename('Order #12/2026: "final"?'), 'Order #12 2026 final.pdf');
  assert.equal(safeFilename('report.PDF'), 'report.pdf');
  assert.equal(safeFilename(''), 'document.pdf');
  assert.equal(safeFilename('  ..  '), 'document.pdf');
  assert.equal(safeFilename('CON'), '_CON.pdf');
  assert.equal(safeFilename('Résumé – Zoë'), 'Résumé – Zoë.pdf');
  assert.ok(safeFilename('x'.repeat(500)).length <= 200);
  assert.equal(
    contentDisposition('Résumé "1".pdf'),
    `attachment; filename="R_sum_ 1.pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%201.pdf`,
  );
  assert.match(contentDisposition('a', true), /^inline; filename="a.pdf"/);
});

test('sendPdf sets type, length and filename, and titles the document', async () => {
  const headers: Record<string, string | number> = {};
  let body: Buffer | undefined;
  await sendPdf({ setHeader: (k, v) => (headers[k] = v), end: (b) => (body = b) }, h(Document, null, h(Page, null, h(Text, null, 'x'))), 'Order 42', { inline: true });
  assert.equal(headers['Content-Type'], 'application/pdf');
  assert.equal(headers['Content-Length'], body!.length);
  assert.match(String(headers['Content-Disposition']), /^inline; filename="Order 42.pdf"/);
  assert.match(parse(body!).all, /\/Title\(Order 42\)/);
});

test('initially empty class components can produce an image on synchronous mount', () => {
  let unmounted = 0;
  class Code extends React.Component {
    state = { ready: false };
    componentDidMount() { this.setState({ ready: true }); }
    componentWillUnmount() { unmounted++; }
    render() {
      return this.state.ready ? h(Image, { src: png(8, 8, 3, (x) => [x * 20, 0, 0]) }) : null;
    }
  }
  const result = parse(renderSync(h(Document, null, h(Page, null, h(Code, null)))));
  assert.match(result.all, /\/Subtype\s*\/Image/);
  assert.equal(unmounted, 1);
});

test('only the last fragment reserves the bottom padding and border', () => {
  const block = (height: number) => h(View, { style: { height } });
  const table = h(View, { style: { paddingBottom: 4, borderBottomWidth: 2 } }, block(50), block(49), block(60));
  assert.equal(parse(renderSync(h(Document, null, h(Page, { size: [200, 100] }, table)))).pages, 2);
  const final = h(View, { style: { paddingBottom: 4 } }, block(50), block(49));
  assert.equal(parse(renderSync(h(Document, null, h(Page, { size: [200, 100] }, final)))).pages, 2);
});

test('a single cell row can split between stacked details', () => {
  const block = (height: number) => h(View, { style: { height } });
  const row = h(View, { style: { flexDirection: 'row' } }, h(View, null, block(25), block(30)));
  const page = h(Page, { size: [200, 100] }, block(70), row, block(65));
  assert.equal(parse(renderSync(h(Document, null, page))).pages, 2);
});

test('contained logos respect left top alignment', () => {
  const src = png(8, 8, 3, x => [x * 20, 0, 0]);
  const p = parse(renderSync(h(Document, null, h(Page, { size: [200, 200] },
    h(Image, { src, style: { width: 100, height: 40, objectFit: 'contain', objectPosition: 'left top' } })))));
  assert.match(p.all, /40 0 0 40 0 160 cm/);
});

test('an element that throws rejects toBlob instead of throwing at the caller', async () => {
  const { pdf, toBlob } = await import('../src/index.ts');
  const Bad = () => {
    throw new Error('bad document');
  };
  await assert.rejects(toBlob(h(Bad, null)), /bad document/);
  await assert.rejects(pdf(h(Bad, null)).toBlob(), /bad document/);
});

const tallHeader = (height: number) => h(View, { fixed: true, style: { height } }, h(Text, null, 'COMPANY'));
const pageTexts = (pdf: Uint8Array) => textOf(pdf).split('\f').slice(0, -1);

test('a repeated header that fills the page is printed once and no row is lost', { skip: !hasPoppler }, () => {
  const small = () => h(Text, { fixed: true }, 'COLUMNS');
  const cases: Record<string, any[]> = {
    'before the rows': [tallHeader(820), small(), ...rows(60)],
    'after a title': [h(Text, null, 'TITLE'), tallHeader(815), h(View, null, small(), ...rows(60))],
    'inside the table': [h(View, null, tallHeader(820), small(), ...rows(60))],
    'two that only fill it together': [tallHeader(420), h(View, { fixed: true, style: { height: 410 } }, h(Text, null, 'BILL TO')), small(), ...rows(60)],
    'as a footer': [small(), ...rows(60), tallHeader(820)],
    'above a block taller than the page': [h(View, null, tallHeader(300), h(View, { wrap: false, style: { height: 1200 } }), h(View, null, small(), ...rows(60)))],
    'filling the page above such a block': [h(View, null, tallHeader(820), h(View, { wrap: false, style: { height: 1200 } }), h(View, null, small(), ...rows(60)))],
    'taller than the page': [tallHeader(1500), small(), ...rows(60)],
  };
  for (const [name, kids] of Object.entries(cases)) {
    const pages = pageTexts(renderSync(h(Document, null, h(Page, null, ...kids))));
    const all = pages.join('\n');
    for (let i = 1; i <= 60; i++) assert.equal(all.match(new RegExp(`Row ${i}\\b`, 'g'))?.length, 1, `${name}: row ${i}`);
    assert.ok(all.includes('COMPANY'), `${name}: header printed`);
    assert.ok(pages.length <= 7, `${name}: ${pages.length} pages`);
    assert.ok(pages[pages.length - 1].includes('COLUMNS'), `${name}: small header still repeats`);
  }
});

test('a header that leaves room keeps repeating, also above a block too tall for any page', { skip: !hasPoppler }, () => {
  for (const body of [rows(90), [h(View, { wrap: false, style: { height: 1200 } }, h(Text, null, 'BIG')), ...rows(60)]]) {
    const pages = pageTexts(renderSync(h(Document, null, h(Page, null, tallHeader(200), ...body))));
    assert.ok(pages.length > 1 && pages.every((p) => p.includes('COMPANY')));
  }
});

test('a page break under a repeated header still splits a long block', { skip: !hasPoppler }, () => {
  const block = (inner: any[]) => h(View, { break: true }, ...inner);
  for (const kids of [
    [h(Text, { fixed: true }, 'HEAD'), h(Text, null, 'INTRO'), block(rows(90))],
    [h(Text, null, 'INTRO'), h(View, null, h(Text, { fixed: true }, 'HEAD'), block(rows(90)))],
  ]) {
    const pages = pageTexts(renderSync(h(Document, null, h(Page, null, ...kids))));
    const all = pages.join('\n');
    for (let i = 1; i <= 90; i++) assert.equal(all.match(new RegExp(`Row ${i}\\b`, 'g'))?.length, 1, `row ${i}`);
    assert.ok(pages.slice(1).every((p) => p.includes('HEAD')));
  }
});

test('images given as an address with headers are downloaded once and reused', async () => {
  const hits: Record<string, number> = {};
  const big = png(1000, 1000, 3, (x, y) => [(x * 7919 + y * 104729) % 251, (x * y) % 253, (x * 31 + y * y) % 247]);
  let status = 200;
  const server = createServer((q, r) => {
    hits[q.url!] = (hits[q.url!] || 0) + 1;
    r.statusCode = status;
    r.end(q.url!.startsWith('/big') ? big : png(4, 4, 3, () => [255, 0, 0]));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  const at = `http://127.0.0.1:${(server.address() as any).port}`;
  const draw = (path: string, more: any = {}) => renderToBuffer(h(Document, null, ...[1, 2].map(() =>
    h(Page, null, h(Image, { src: { uri: at + path, method: 'GET', headers: { 'Cache-Control': 'no-cache' }, ...more }, style: { width: 40 } })))));
  const warn = console.warn;
  try {
    clearImageCache();
    const first = await draw('/logo');
    assert.deepEqual(await draw('/logo'), first);
    assert.equal(hits['/logo'], 1, 'one download for two pages and two documents');
    assert.equal(parse(first).all.match(/\/Subtype\/Image/g)?.length, 1, 'stored once');
    await draw('/logo', { headers: { Authorization: 'other' } });
    assert.equal(hits['/logo'], 2, 'other headers are another image');
    await draw('/post', { method: 'POST' });
    assert.equal(hits['/post'], 2, 'only plain downloads are reused');
    console.warn = () => {};
    status = 500;
    await draw('/late');
    status = 200;
    await draw('/late');
    assert.equal(hits['/late'], 2, 'a failed download is tried again');
    // More than the store holds: the oldest go, the newest stay.
    const n = Math.ceil((48 << 20) / big.length) + 2;
    for (let i = 0; i < n; i++) await draw('/big' + i);
    await draw('/big' + (n - 1));
    await draw('/big0');
    assert.equal(hits['/big' + (n - 1)], 1);
    assert.equal(hits['/big0'], 2);
    assert.ok(n < 64, `store limited by size, ${n} images of ${big.length} bytes`);
  } finally {
    console.warn = warn;
    clearImageCache();
    server.close();
  }
});
