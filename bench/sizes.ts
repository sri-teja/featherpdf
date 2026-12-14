// Output size on a text-only page: standard font, then a custom TrueType font.
// Run: node bench/sizes.ts
import React from 'react';
import { existsSync, readFileSync } from 'node:fs';
import * as RP from '@react-pdf/renderer';
import * as FP from '../src/node.ts';

const h = React.createElement as any;
const FONT = ['/System/Library/Fonts/Supplemental/Arial.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'].find(existsSync);

const page = (L: any, font: string) =>
  h(L.Document, null,
    h(L.Page, { style: { padding: 40, fontFamily: font, fontSize: 10 } },
      Array.from({ length: 40 }, (_, i) =>
        h(L.View, { key: i, style: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#e6e4de', paddingVertical: 5 } },
          h(L.Text, { style: { flex: 1 } }, `Product line ${i + 1}: hand-finished oak shelf`),
          h(L.Text, { style: { width: 70, textAlign: 'right' } }, `$${(i * 3.25).toFixed(2)}`)))));

const kb = (b: Uint8Array) => (b.length / 1024).toFixed(1) + ' KB';
console.log('| | Helvetica (built in) | custom TrueType font |\n|---|---|---|');
for (const [name, L] of [['react-pdf', RP], ['featherpdf', FP]] as const) {
  const a = await (L as any).renderToBuffer(page(L, 'Helvetica'));
  let b = '';
  if (FONT) {
    (L as any).Font.register({ family: 'Custom', src: L === RP ? FONT : readFileSync(FONT) });
    b = kb(await (L as any).renderToBuffer(page(L, 'Custom')));
  }
  console.log(`| ${name} | ${kb(a)} | ${b} |`);
}
