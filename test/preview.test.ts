import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';
import { sketch } from '../src/core.ts';
import { Document, Font, Image, Link, Page, renderSync, Text, View } from '../src/node.ts';
import { load } from '../src/node.ts';
import { rupee } from '../src/rupee.ts';
import { h, parse } from './helpers.ts';

const env = { deflate: (d: Uint8Array) => new Uint8Array(deflateSync(d)), inflate: (d: Uint8Array) => new Uint8Array(inflateSync(d)), load };
Font.register(rupee);

const logo = readFileSync(new URL('../bench/fixtures/logo.png', import.meta.url));
const doc = () =>
  h(Document, null,
    h(Page, { size: 'A5', style: { padding: 30, fontSize: 10 } },
      h(Image, { src: logo, style: { width: 60, height: 20, opacity: 0.5 } }),
      h(View, { style: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 6, padding: 6, overflow: 'hidden', backgroundColor: '#eee' } },
        h(Text, { style: { textDecoration: 'underline', fontFamily: ['Helvetica', 'Rupee'] } }, 'Total ₹1,234.50')),
      ...Array.from({ length: 60 }, (_, i) => h(Text, { key: i, style: { borderBottomWidth: 1, borderBottomColor: 'red' } }, `Line ${i + 1}`)),
      h(Text, { fixed: true, style: { position: 'absolute', bottom: 10, left: 30 }, render: ({ pageNumber, totalPages }: any) => `Page ${pageNumber} of ${totalPages}` })));

// every operator the PDF writer emits for graphics must be one the canvas painter handles
const PAINTED = new Set(['q', 'Q', 'cm', 're', 'm', 'l', 'c', 'h', 'f', 'S', 'W', 'n', 'g', 'rg', 'G', 'RG', 'w', 'd', 'gs', 'Do']);

test('preview pages match the PDF: same pages, same text, known operators only', async () => {
  const pdf = parse(renderSync(doc()));
  const sk = await sketch(doc(), env, { dpi: false });
  assert.equal(sk.pages.length, pdf.pages);
  const texts = sk.pages.flatMap((p) => p.ops.filter((o) => typeof o !== 'string').map((o: any) => o.t));
  assert.ok(texts.includes('Total '), 'built-in font part');
  assert.ok(texts.includes('₹') && texts.includes('1,234.50'), 'only ₹ comes from the fallback font');
  assert.ok(texts.includes('Line 60'));
  assert.deepEqual(texts.filter((t) => t.startsWith('Page')), ['Page 1 of 2', 'Page 2 of 2']);
  for (const p of sk.pages)
    for (const o of p.ops) {
      if (typeof o !== 'string') continue;
      assert.doesNotMatch(o, /\bBT\b|\bTj\b|\bTJ\b/, 'no PDF text in preview operators');
      for (const m of o.matchAll(/\[[^\]]*\]|\/\S+|\S+/g)) {
        const t = m[0];
        if (t[0] === '[' || t[0] === '/' || !Number.isNaN(+t)) continue;
        assert.ok(PAINTED.has(t), `operator ${t}`);
      }
    }
  assert.equal(sk.imgs.size, 1);
  assert.deepEqual([...sk.gs.values()], [0.5]);
});

test('preview text sits where the PDF draws it', async () => {
  const one = h(Document, null, h(Page, { size: [300, 200], style: { padding: 20 } }, h(Text, { style: { fontSize: 12, textAlign: 'right' } }, 'Right aligned')));
  const sk = await sketch(one, env);
  const item: any = sk.pages[0].ops.find((o) => typeof o !== 'string');
  const m = /([\d.]+) ([\d.]+) Td \(Right aligned\)Tj/.exec(parse(renderSync(one)).all)!;
  assert.equal(item.x.toFixed(2), (+m[1]).toFixed(2));
  assert.equal(item.y.toFixed(2), (+m[2]).toFixed(2));
});

test('preview text layer data: widths, spaces, line ends and links', async () => {
  const one = h(Document, null,
    h(Page, { size: [300, 200], style: { padding: 20, fontSize: 10 } },
      h(Text, null, 'Hello ', h(Text, { style: { fontWeight: 'bold' } }, 'bold'), ' world'),
      h(Text, null, 'Docs: ', h(Link, { src: 'https://example.com' }, 'example.com'))));
  const sk = await sketch(one, env);
  const items: any[] = sk.pages[0].ops.filter((o) => typeof o !== 'string');
  // copying the text layer gives the original text back, a line per line
  const copied = items.map((i) => i.t + (i.a ? ' ' : '') + (i.e ? '\n' : '')).join('').replace(/ +/g, ' ');
  assert.equal(copied.replace(/ \n/g, '\n'), 'Hello bold world\nDocs: example.com\n');
  for (const i of items) assert.ok(i.w > 0, `width for ${i.t}`);
  assert.deepEqual(sk.pages[0].links.map((l) => l.href), ['https://example.com']);
  const l = sk.pages[0].links[0];
  assert.ok(l.x > 20 && l.w > 30 && l.h > 5 && l.y > 20 && l.y < 60, JSON.stringify(l));
});
