import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Ctx } from '../src/build.ts';
import { layout } from '../src/layout.ts';
import { Document, Image, Page, Text, View, renderSync } from '../src/node.ts';
import { breaks } from '../src/registry.ts';
import { parseTTF } from '../src/ttf.ts';
import { h, parse } from './helpers.ts';

test('a fixed block following a title stays before the body and repeats without the title', () => {
  const result = parse(renderSync(h(Document, null, h(Page, null,
    h(Text, null, 'Title'), h(Text, { fixed: true }, 'Company'),
    h(Text, null, 'Items'), h(Text, { break: true }, 'More'), h(Text, { fixed: true }, 'Footer')))));
  assert.equal(result.pages, 2);
  assert.deepEqual(result.all.match(/Title|Company|Items|More|Footer/g), ['Title', 'Company', 'Items', 'Footer', 'Company', 'More', 'Footer']);
});

test('width queries follow the page when styles are reused', () => {
  const ctx = new Ctx();
  const style = { '@media max-width: 400': { flexDirection: 'column' }, '@media min-width: 400': { flexDirection: 'row' } };
  for (const width of [595, 297, 595]) {
    ctx.pageWidth = width;
    assert.equal(ctx.box('view', { style }, {})!.s.flexDirection, width < 400 ? 'column' : 'row');
  }
});

test('wrapped rows measure percentage cells through an unsized wrapper', () => {
  const cells = h(View, { style: { flexDirection: 'row' } },
    ...[30, 70].map(w => h(View, { style: { width: w + '%', height: 12 } })));
  const box = new Ctx().box('view', { style: { flexDirection: 'row', flexWrap: 'wrap' },
    children: [h(View, null, cells), cells] }, {})!;
  layout(box, 500);
  assert.equal(box.c[0].c[0].c[1].w, 350);
  assert.equal(box.c[1].y, 12);
});

test('auto left margin right-aligns an intrinsic row', () => {
  const box = new Ctx().box('view', { children: h(View, {
    style: { marginHorizontal: 'auto', marginRight: 0 } }, h(View, { style: { width: 60 } })) }, {})!;
  layout(box, 500);
  assert.equal(box.c[0].x, 440);
});

test('auto margins in a row take the free space before justifyContent', () => {
  const xs = (row: object, ...kids: object[]) => {
    const box = new Ctx().box('view', { style: { flexDirection: 'row', ...row },
      children: kids.map(style => h(View, { style: { width: 100, height: 10, ...style } })) }, {})!;
    layout(box, 500);
    return box.c.map(c => c.x);
  };
  assert.deepEqual(xs({}, { marginLeft: 'auto' }), [400]);
  assert.deepEqual(xs({}, {}, { marginLeft: 'auto' }), [0, 400]);
  assert.deepEqual(xs({}, { marginHorizontal: 'auto' }), [200]);
  assert.deepEqual(xs({ justifyContent: 'center' }, { marginRight: 'auto' }, {}), [0, 400]);
  assert.deepEqual(xs({}, { width: 300, flexShrink: 0 }, { width: 300, flexShrink: 0, marginLeft: 'auto' }), [0, 300]);
});

test('flex: 1 columns share what is left after their padding and borders', () => {
  const box = new Ctx().box('view', { style: { flexDirection: 'row' },
    children: [{ flex: 1, paddingRight: 30 }, { flex: 1, paddingLeft: 8, borderRightWidth: 2 }, { flex: 1 }].map(style => h(View, { style })) }, {})!;
  layout(box, 340);
  assert.deepEqual(box.c.map(c => c.w), [130, 110, 100]);
});

test('wrapped table paginates whole flex lines and repeats its nested header', () => {
  const cell = (label: string, height: number) =>
    h(Text, { style: { width: '50%', height, fontSize: 8 } }, label);
  const table = h(View, { style: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 } },
    h(Text, { fixed: true, style: { width: '100%', height: 12, fontSize: 8 } }, 'HEAD'),
    ...Array.from({ length: 5 }, (_, i) => [cell('L' + i, 10), cell('R' + i, 20)]));
  const result = parse(renderSync(h(Document, null, h(Page, { size: [160, 60] }, table))));
  assert.equal(result.pages, 3);
  assert.deepEqual(result.all.match(/HEAD|[LR][0-4]/g),
    ['HEAD', 'L0', 'R0', 'L1', 'R1', 'HEAD', 'L2', 'R2', 'L3', 'R3', 'HEAD', 'L4', 'R4']);
});

test('auto width bank columns give nested percentage cells nonzero width', () => {
  const box = new Ctx().box('view', {
    style: { flexDirection: 'row' },
    children: [
      h(View, { style: { width: 100 } }),
      h(View, null, h(View, { style: { flexDirection: 'row' } },
        h(View, { style: { width: '35%' } }), h(View, { style: { width: '65%' } }))),
    ],
  }, {})!;
  layout(box, 300);
  assert.equal(box.c[1].w, 225);
  assert.equal(box.c[1].c[0].c[0].w, 78.75);
});

test('nested views inside text preserve inline labels and skip hidden content', () => {
  const result = parse(renderSync(h(Document, null, h(Page, null, h(Text, null,
    h(View, null, h(Text, null, 'Supply')), h(View, { style: { display: 'none' } }, 'hidden'))))));
  assert.match(result.all, /Supply/);
  assert.doesNotMatch(result.all, /hidden/);
});

test('a trailing newline ends the last line without adding an extra one', () => {
  const pdf = (s: string) => renderSync(h(Document, null, h(Page, null, h(Text, null, s), h(Text, null, 'next'))));
  assert.deepEqual(pdf('Label\n'), pdf('Label'));
  assert.notDeepEqual(pdf('Label\n\n'), pdf('Label'));
});

test('narrow numeric cells keep digits together without changing the next cell', () => {
  const cell = (width: number) => h(Text, { style: { width, fontSize: 10 } }, '84716060');
  const result = parse(renderSync(h(Document, null, h(Page, null, cell(43), cell(80), cell(15)))));
  assert.equal(result.all.match(/84716060/g)?.length, 2);
  assert.match(result.all, /-0?\.\d+ Tc/);
  assert.match(result.all, /\n0 Tc/);
});

test('row numbers and percentages stay on one line in a narrow cell', () => {
  const lines = (n: string, width: number) => {
    const cell = h(Text, { style: { width, fontSize: 10 } }, n);
    return parse(renderSync(h(Document, null, h(Page, null, cell)))).all.match(/\([\d.%]+\)/g);
  };
  // Helvetica digits are 5.56 wide at this size, so each width is too narrow for its number.
  for (const [n, width] of [['10', 11], ['10', 6], ['100', 16], ['100', 6], ['18%', 15], ['12.5%', 15]] as const) assert.deepEqual(lines(n, width), [`(${n})`]);
  assert.ok(lines('84716060', 15)!.length > 1);
});

test('a number stays whole when its own hyphenation callback keeps it whole', () => {
  const count = (p: any) => parse(renderSync(h(Document, null, h(Page, null,
    h(Text, { ...p, style: { width: 20, fontSize: 10 } }, '84716060'))))).all.match(/\(\d+\)/g)!.length;
  assert.ok(count({}) > 1);
  assert.ok(count({ hyphenationCallback: (w: string) => Array.from(w) }) > 1);
  assert.equal(count({ hyphenationCallback: (w: string) => [w] }), 1);
});

test('text that fits stays on the page when only the padding and border below it overflow', () => {
  const detail = (cells: any) => h(View, { style: { borderBottomWidth: 1 } },
    h(View, { style: { height: 20 } }),
    h(View, { style: { flexDirection: 'row', paddingVertical: 3 } }, ...cells));
  const text = h(View, null, h(Text, { style: { fontSize: 10, lineHeight: 1 } }, 'Description'));
  for (const cells of [[text], [h(View, { style: { width: 10 } }), text]]) {
    // 20 + 3 + 10 fits in 34, the 3 of padding and the border do not
    const result = parse(renderSync(h(Document, null, h(Page, { size: [200, 34] },
      detail(cells), h(View, { style: { height: 20 } }, h(Text, { style: { fontSize: 10 } }, 'Next'))))));
    const pages = Array.from(result.streams.values(), s => s.toString('latin1')).filter(s => /Description|Next/.test(s));
    assert.equal(pages.length, 2);
    assert.match(pages[0], /Description/);
    assert.match(pages[1], /Next/);
  }
});

test('side by side blocks move together when only one fits without its bottom padding', () => {
  const cell = (label: string, height: number) => h(View, { style: { width: '50%', paddingBottom: 4 } },
    h(View, { style: { height } }, h(Text, { style: { fontSize: 8 } }, label)));
  const result = parse(renderSync(h(Document, null, h(Page, { size: [200, 60] },
    h(View, { style: { height: 20 } }, h(Text, { style: { fontSize: 8 } }, 'Total')),
    h(View, { style: { flexDirection: 'row' } }, cell('Bank', 38), cell('Signature', 50)),
    h(Text, { style: { fontSize: 8 } }, 'Notes')))));
  const pages = Array.from(result.streams.values(), s => s.toString('latin1')).filter(s => s.includes('BT'));
  assert.doesNotMatch(pages[0], /Bank|Signature/);
  assert.match(pages[1], /Bank[\s\S]*Signature/);
});

test('a detail row continues across pages with borders on empty sibling cells', () => {
  const style = { width: '50%', borderRightWidth: 0.5 };
  const row = h(View, { style: { flexDirection: 'row' } },
    h(View, { style }, h(Text, null, ' ')),
    h(View, { style }, ...['Batch', 'Description'].map(t => h(Text, { style: { height: 30, fontSize: 9 } }, t))));
  const result = parse(renderSync(h(Document, null, h(Page, { size: [200, 80] },
    h(View, { style: { height: 40 } }), row, h(View, { style: { height: 45 } })))));
  assert.equal(result.pages, 2);
  assert.deepEqual(result.all.match(/Batch|Description/g), ['Batch', 'Description']);
  assert.equal(result.all.match(/ 0?\.5 (40|30) re/g)?.length, 4);
});

test('split columns retain notes above a signature that continues on the next page', () => {
  const column = (...children: any[]) => h(View, { style: { width: '50%' } }, ...children);
  const label = (text: string, height: number) => h(Text, { style: { height, fontSize: 8 } }, text);
  const result = parse(renderSync(h(Document, null, h(Page, { size: [180, 100] },
    label('Bank', 60),
    h(View, { style: { flexDirection: 'row' } },
      column(label('Notes', 20), label('Terms', 25)),
      column(label('Company', 20), label('Signature', 50)))))));
  const pages = Array.from(result.streams.values(), s => s.toString('latin1')).filter(s => s.includes('BT'));
  assert.equal(pages.length, 2);
  assert.deepEqual(pages[0].match(/Bank|Notes|Terms|Company|Signature/g), ['Bank', 'Notes', 'Company']);
  assert.deepEqual(pages[1].match(/Bank|Notes|Terms|Company|Signature/g), ['Terms', 'Signature']);
});

test('fixed bottom divider closes every fragment after the last visible row', () => {
  const row = () => h(View, { wrap: false, style: { height: 30 } });
  const result = parse(renderSync(h(Document, null, h(Page, { size: [100, 70] },
    h(View, null, row(), row(), row(), h(View, { fixed: true, style: { borderBottomWidth: 0.5 } }))))));
  assert.equal(result.pages, 2);
  assert.match(result.all, /0 9.75 m 100 9.75 l S/);
  assert.match(result.all, /0 39.75 m 100 39.75 l S/);
});

test('a thin bottom rule is painted after the adjoining background', () => {
  const result = parse(renderSync(h(Document, null, h(Page, { size: [100, 70] },
    h(View, { style: { height: 25, borderBottomWidth: 0.5 } }),
    h(View, { style: { height: 30, backgroundColor: 'white' } })))));
  assert.match(result.all, /100 30 re\nf[\s\S]*0 45\.25 m 100 45\.25 l S/);
});

test('split rows keep both column borders down to the bottom margin', () => {
  const cell = (...children: any[]) => h(View, { style: { width: '50%', borderRightWidth: 1 } }, ...children);
  const line = (title: string, height: number) => h(Text, { style: { fontSize: 8, height } }, title);
  const row = h(View, { style: { flexDirection: 'row' } },
    cell(line('Notes', 15)), cell(line('Company', 20), line('Signature', 45)));
  const result = parse(renderSync(h(Document, null, h(Page, { size: [200, 100], style: { paddingBottom: 10 } },
    line('Table', 40), row))));
  assert.equal(result.pages, 2);
  assert.equal(result.all.match(/ 10 1 50 re/g)?.length, 2);
});

test('bottom padding can continue without moving a description that fits', () => {
  const line = (title: string, height: number) => h(Text, { style: { fontSize: 8, height } }, title);
  const row = h(View, { style: { flexDirection: 'row' } },
    h(View, { style: { width: '50%', paddingBottom: 5 } }, line('Batch', 12), line('Description', 26)),
    h(View, { style: { width: '50%' } }));
  const result = parse(renderSync(h(Document, null, h(Page, { size: [200, 100] },
    line('Header', 60), row, line('Next', 20)))));
  const pages = Array.from(result.streams.values(), s => s.toString('latin1')).filter(s => s.includes('BT'));
  assert.equal(pages.length, 2);
  assert.match(pages[0], /Description/);
  assert.doesNotMatch(pages[1], /Description/);
  assert.match(pages[1], /Next/);
});

test('wrapped rows include the gap before every new line', () => {
  const box = new Ctx().box('view', { style: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
    children: Array.from({ length: 3 }, () => h(View, { style: { width: 80, height: 20 } })) }, {})!;
  layout(box, 100);
  assert.deepEqual(box.c.map(c => c.y), [0, 29, 58]);
  assert.equal(box.h, 78);
});

test('absolute headers include margins inside their insets', () => {
  const box = new Ctx().box('view', { children: h(View, {
    style: { position: 'absolute', top: 0, marginTop: 9, left: 2, right: 2, marginHorizontal: 3 },
  }) }, {})!;
  layout(box, 100);
  const [header] = box.c;
  assert.deepEqual([header.x, header.y, header.w], [5, 9, 90]);
});

/** The rupee font with a GPOS table added that kerns "₹₹" by -200 units: glyph pairs, or glyph classes behind an extension lookup. */
const kerned = (classes: boolean): Uint8Array => {
  const src = new Uint8Array(readFileSync(new URL('../fonts/rupee.ttf', import.meta.url)));
  const g = (parseTTF(src) as any).gid(0x20b9);
  const sub = classes
    ? [2, 24, 4, 0, 30, 30, 2, 2, 0, 0, 0, -200, /* coverage */ 1, 1, g, /* classes */ 1, g, 1, 1]
    : [1, 12, 4, 0, 1, 18, /* coverage */ 1, 1, g, /* pairs */ 1, g, -200];
  const lookup = classes ? [9, 0, 1, 8, 1, 2, 0, 8, ...sub] : [2, 0, 1, 8, ...sub];
  const words = [
    1, 0, 10, 30, 44, // header: script, feature and lookup lists
    1, 0x4446, 0x4c54, 8, 4, 0, 0, 0xffff, 1, 0, // DFLT script, default language, feature 0
    1, 0x6b65, 0x726e, 8, 0, 1, 0, // kern feature, lookup 0
    1, 4, ...lookup,
  ];
  const gpos = new Uint8Array(words.length * 2 + (words.length % 2) * 2);
  words.forEach((x, i) => new DataView(gpos.buffer).setInt16(i * 2, x));
  const v = new DataView(src.buffer);
  const n = v.getUint16(4);
  const dir = 12 + n * 16;
  const out = new Uint8Array(src.length + 16 + gpos.length);
  const o = new DataView(out.buffer);
  out.set(src.subarray(0, dir));
  out.set(src.subarray(dir), dir + 16);
  out.set(gpos, src.length + 16);
  o.setUint16(4, n + 1);
  for (let i = 0; i < n; i++) o.setUint32(12 + i * 16 + 8, v.getUint32(12 + i * 16 + 8) + 16);
  out.set([...'GPOS'].map((c) => c.charCodeAt(0)), dir);
  o.setUint32(dir + 8, src.length + 16);
  o.setUint32(dir + 12, gpos.length);
  return out;
};

test('font kerning narrows measured and drawn text', () => {
  const plain = parseTTF(new Uint8Array(readFileSync(new URL('../fonts/rupee.ttf', import.meta.url))));
  const one = plain.measure!('₹')!;
  assert.equal(plain.measure!('₹₹'), one * 2);
  assert.match(plain.show('₹₹', 10), /\)Tj$/);
  for (const classes of [false, true]) {
    const face = parseTTF(kerned(classes)) as any;
    const k = 200000 / face.upm;
    assert.ok(Math.abs(face.measure('₹₹') - (one * 2 - k)) < 1e-6);
    assert.equal(face.measure('₹ ₹'), one * 2 + face.width(32));
    assert.match(face.show('₹₹', 10), new RegExp(`^\\[\\(.*\\)${Math.round(k * 100) / 100}\\(.*\\)\\]TJ$`, 's'));
  }
});

test('a word its callback keeps whole is tightened when that makes it fit', () => {
  breaks.hyphenate = (w) => [w];
  try {
    const run = (width: number) => parse(renderSync(h(Document, null, h(Page, null,
      h(Text, { style: { width, fontSize: 10 } }, 'HSN/SAC'))))).all.match(/\([A-Z/]+\)(?=Tj)/g)!;
    assert.deepEqual(run(40), ['(HSN/SAC)']);
    assert.ok(run(20).length > 1);
  } finally {
    breaks.hyphenate = undefined;
  }
});

test('an image narrowed by its maximum height does not widen the box around it', () => {
  const src = new Uint8Array(readFileSync(new URL('../bench/fixtures/logo.png', import.meta.url)));
  const box = new Ctx().box('view', { style: { flexDirection: 'row' }, children: [
    h(View, {}, h(Image, { src, style: { maxWidth: 90, maxHeight: 30, paddingTop: 5, marginRight: 9 } })), h(View, { style: { flex: 1 } })] }, {})!;
  box.c[0].c[0].ir!.img = { w: 200, h: 300 } as any;
  layout(box, 300);
  assert.ok(Math.abs(box.c[0].w - (25 * 200 / 300 + 9)) < 1e-6);
});

test('a percentage inside a box sized by its content is not applied twice', () => {
  for (const flexDirection of ['row', 'column'] as const) {
    const address = h(View, { style: { width: '33%' } });
    const box = new Ctx().box('view', { style: { flexDirection: 'row' }, children: [
      h(View, { style: { width: '33%' } }), h(View, { style: { flexDirection } }, address)] }, {})!;
    layout(box, 300);
    assert.deepEqual([box.c[1].x, box.c[1].w, box.c[1].c[0].w].map(Math.round), [99, 99, 99]);
  }
  // a box that grew takes percentages from its own width
  const box = new Ctx().box('view', { style: { flexDirection: 'row' }, children: [
    h(View, { style: { width: 100 } }), h(View, { style: { flex: 1 } }, h(View, { style: { width: '50%' } }))] }, {})!;
  layout(box, 300);
  assert.deepEqual([box.c[1].w, box.c[1].c[0].w], [200, 100]);
});

test('names with non-breaking spaces wrap at them when the callback returns plain spaces', () => {
  const lines = (width: number) => parse(renderSync(h(Document, null, h(Page, null,
    h(Text, { style: { width, fontSize: 10 } }, 'Grade\u00a0304\u00a0Schedule\u00a040'))))).all.match(/\([^)]*\)(?=Tj)/g);
  breaks.hyphenate = (w) => w.replace(/\u00a0/g, ' ').split(/( +)/).filter(Boolean);
  try {
    assert.deepEqual(lines(62), ['(Grade 304)', '(Schedule 40)']);
    assert.deepEqual(lines(200), ['(Grade 304 Schedule 40)']);
  } finally {
    breaks.hyphenate = undefined;
  }
});

test('minHeight rows and columns place their children in the final height', () => {
  const kid = (style = {}) => h(View, { style: { width: 10, height: 10, ...style } });
  const ys = (style: any, ...kids: any[]) => {
    const box = new Ctx().box('view', { style, children: kids }, {})!;
    layout(box, 100);
    return [box.h, ...box.c.map(c => c.y)];
  };
  const row = { flexDirection: 'row', minHeight: 30 };
  assert.deepEqual(ys({ ...row, alignItems: 'center' }, kid()), [30, 10]);
  assert.deepEqual(ys({ ...row, alignItems: 'flex-end' }, kid(), kid({ alignSelf: 'flex-start' })), [30, 20, 0]);
  assert.deepEqual(ys({ ...row, alignItems: 'center', borderTopWidth: 2, paddingBottom: 4 }, kid()), [30, 9]);
  assert.deepEqual(ys({ minHeight: 40, justifyContent: 'space-between' }, kid(), kid()), [40, 0, 30]);
  assert.deepEqual(ys({ ...row, alignItems: 'center' }, kid({ height: 50 })), [50, 0], 'taller content sets the height');
  assert.deepEqual(ys({ ...row, alignItems: 'center', flexWrap: 'wrap' }, kid()), [30, 0], 'wrapped lines stay at the top');
});
