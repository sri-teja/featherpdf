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
