import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ctx } from '../src/build.ts';
import { layout } from '../src/layout.ts';
import { Document, Page, Text, View, renderSync } from '../src/node.ts';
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
