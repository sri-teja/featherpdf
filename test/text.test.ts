import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Document, enableShaping, Font, Link, Page, renderSync, renderToBuffer, Text, View } from '../src/node.ts';
import { rupee } from '../src/rupee.ts';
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

// System fonts with Devanagari and Arabic tables (macOS); tests skip without them.
const UNI = '/System/Library/Fonts/Supplemental/Arial Unicode.ttf';
const AR = '/System/Library/Fonts/SFArabic.ttf';

Font.register(rupee);

test('fallback lists: ₹ comes from the Rupee font, the rest stays built-in', () => {
  const pdf = renderSync(h(Document, null, h(Page, null, h(Text, { style: { fontFamily: ['Helvetica', 'Rupee'] } }, 'Total ₹1,234.50'))));
  const p = parse(pdf);
  assert.match(p.all, /\(Total \)Tj/);
  assert.match(p.all, /\/BaseFont\/[A-Z]{6}\+FeatherRupee-Regular/);
  assert.ok(pdf.length < 3000, `small file, got ${pdf.length}`);
  if (hasPoppler) assert.match(textOf(pdf), /Total ₹1,234.50/);
});

test('fallback lists also accept a CSS-style string and pick bold', () => {
  const pdf = renderSync(h(Document, null, h(Page, null, h(Text, { style: { fontFamily: 'Helvetica, "Rupee"', fontWeight: 'bold' } }, '₹5'))));
  assert.match(parse(pdf).all, /FeatherRupee-Bold/);
  assert.match(parse(pdf).all, /Helvetica-Bold/);
});

test('flexWrap puts children on new lines', () => {
  const tags = Array.from({ length: 12 }, (_, i) => h(View, { style: { width: 100, height: 20, marginRight: 5 } }, h(Text, null, 'T' + i)));
  const pdf = renderSync(h(Document, null, h(Page, { size: [300, 400] }, h(View, { style: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 4 } }, ...tags))));
  // 300pt fits two 105pt tags per line, so the last tag sits on line 6
  const p = parse(pdf);
  // Td moves are relative inside a text object (BT): add them up
  const ys: number[] = [];
  let y = 0;
  for (const m of p.all.matchAll(/BT\n|(-?[\d.]+) (-?[\d.]+) Td \((T\d+)\)Tj/g)) {
    if (m[0] === 'BT\n') y = 0;
    else (y += +m[2]), ys.push(y);
  }
  assert.equal(ys.length, 12);
  assert.equal(new Set(ys.map(Math.round)).size, 6);
  if (hasPoppler) {
    const lines = textOf(pdf).split('\n').filter((l) => /T\d/.test(l));
    assert.equal(lines.length, 6);
  }
});

test('maxLines with textOverflow ellipsis ends in …', () => {
  const pdf = renderSync(
    h(Document, null, h(Page, { size: [200, 200] }, h(Text, { maxLines: 2, style: { textOverflow: 'ellipsis', fontSize: 12 } }, 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'))),
  );
  if (hasPoppler) {
    const t = textOf(pdf).trim().split('\n');
    assert.equal(t.length, 2);
    assert.match(t[1], /…$/);
  } else assert.match(parse(pdf).all, /\\205\)Tj|…/);
});

test('whiteSpace pre-wrap keeps leading spaces', () => {
  const a = renderSync(h(Document, null, h(Page, null, h(Text, { style: { whiteSpace: 'pre-wrap' } }, 'a\n    b'))));
  assert.match(parse(a).all, /\(    \)Tj|\(    b\)Tj/);
});

test('shapes Devanagari with HarfBuzz and keeps copyable text', { skip: !existsSync(UNI) }, async () => {
  assert.equal(await enableShaping(), true);
  Font.register({ family: 'Uni', src: readFileSync(UNI) });
  const pdf = await renderToBuffer(h(Document, null, h(Page, null, h(Text, { style: { fontFamily: 'Uni' } }, 'शुक्रिया कुल'))));
  const p = parse(pdf);
  assert.match(p.all, /TJ/);
  // the conjunct क्र is fewer glyphs than characters
  // two bytes per glyph inside the TJ arrays' strings
  let glyphs = 0;
  for (let i = p.all.indexOf('Td ['); i >= 0; i = p.all.indexOf('Td [', i + 1)) {
    for (let j = i + 4; p.all[j] !== ']'; j++) {
      if (p.all[j] !== '(') continue;
      let n = 0;
      for (j++; p.all[j] !== ')'; j++, n++) if (p.all[j] === '\\') j++;
      glyphs += n / 2;
    }
  }
  assert.ok(glyphs < 'शुक्रियाकुल'.length, `shaped to ${glyphs} glyphs`);
  if (hasPoppler) assert.match(textOf(pdf).replace(/\s+/g, ''), /शुक्रियाकुल/);
});

test('Arabic lines read right to left with numbers left to right', { skip: !existsSync(AR) }, async () => {
  await enableShaping();
  Font.register({ family: 'Ar', src: readFileSync(AR) });
  const pdf = await renderToBuffer(h(Document, null, h(Page, null, h(Text, { style: { fontFamily: ['Ar', 'Helvetica'], fontSize: 14 } }, 'المبلغ 1,234.50 شكرا'))));
  // drawn left to right: last Arabic word, then the number (digits in order, from Helvetica), then the first word
  const ops = [...parse(pdf).all.matchAll(/\]TJ|\(([^)]*)\)Tj/g)].map((m) => m[1] ?? 'ar').filter((x) => x.trim());
  assert.deepEqual(ops, ['ar', '1,234.50', 'ar']);
  if (hasPoppler) assert.match(textOf(pdf).replace(/\s+/g, ''), /1,234\.50/);
});

test('letter spacing does not carry over to the next text', () => {
  const pdf = renderSync(h(Document, null, h(Page, null,
    h(Text, { style: { letterSpacing: 3 } }, 'Wide'),
    h(View, { style: { opacity: 0.5 } }, h(Text, null, 'Inside')),
    h(Text, null, 'Plain words here'))));
  // character spacing is reset before text that has none
  assert.match(parse(pdf).all, /3 Tc[\s\S]*0 Tc/);
  if (hasPoppler) assert.match(textOf(pdf), /Plain words here/);
});

test('long words use registered break points in the space after a phone number', () => {
  const line = (value: string) => parse(renderSync(h(Document, null, h(Page, null,
    h(Text, { style: { fontFamily: 'Courier', fontSize: 10, width: 120 } }, value))))).all;
  const contact = 'Ph: 1234567890 customer@example.com';
  const original = line(contact);
  try {
    Font.registerHyphenationCallback(word => Array.from(word));
    assert.match(line(contact), /cust-/);
    // The complete address must reach the callback, even with internal hyphens.
    assert.match(line('user-01-abc@example.com'), /user-01-abc@example-/);
    assert.match(line('abcdefghijklmnopqrs-example.com'), /abcdefghijklmnopqrs-/);
    assert.doesNotMatch(line('abcdefghijklmnopqrs-example.com'), /--/);
    assert.match(line(contact), /omer@example.com/);
    assert.doesNotMatch(line('Ph: 1234567890 a@b.c'), /a@b-/);
    Font.registerHyphenationCallback(() => ['cus', 'tomer@example.com']);
    assert.match(line(contact), /cus-/);
    Font.registerHyphenationCallback(word => [word]);
    assert.equal(line(contact), original);
  } finally {
    Font.registerHyphenationCallback();
  }
  assert.equal(line(contact), original);
});

test('a character the font lacks is drawn from the built-in font', () => {
  // U+0085 is an ellipsis from text decoded with the wrong character set
  for (const t of ['₹…', '₹\u0085']) {
    const p = parse(renderSync(h(Document, null, h(Page, null, h(Text, { style: { fontFamily: 'Rupee' } }, t)))));
    assert.match(p.all, /\(\x85\)Tj/);
    assert.match(p.all, /\/BaseFont\/Helvetica\//);
  }
});

test('text outside a Text is not drawn, except in a Link', () => {
  // {count && <View />} leaves a 0, which must not add a page after a full one
  const full = h(View, { style: { height: 100 } }, 0, 'loose');
  const p = parse(renderSync(h(Document, null, h(Page, { size: [200, 100] }, 0, full, 0))));
  assert.equal(p.pages, 1);
  assert.doesNotMatch(p.all, /Tj/);
  assert.match(parse(renderSync(h(Document, null, h(Page, null, h(Link, { src: 'https://a.b' }, 'linked'))))).all, /\(linked\)Tj/);
});

test('a letter no font has prints as a dot, a missing symbol does not', () => {
  const draw = (t: string) => {
    const pdf = renderSync(h(Document, null, h(Page, null, h(Text, { style: { fontFamily: 'Rupee' } }, t))));
    return parse(pdf).all;
  };
  // vowel signs go with their letter: 3 letters, 1 sign
  assert.match(draw('\u0bb0\u0bb5\u0bbf \u0b85'), /\(\.\.\)Tj[^]*\(\.\)Tj|\(\.\. \.\)Tj/);
  // a dot before a number would turn 5 into .5
  assert.doesNotMatch(draw('\u20b8\u0035'), /\(\.5?\)Tj/);
});

test('registerFallback loads a font only for text that needs it', async () => {
  let loads = 0;
  const seen: string[] = [];
  const [regular] = rupee.fonts!;
  Font.register({ family: 'Lazy', src: async () => (loads++, new Uint8Array(await (regular.src as () => Promise<ArrayBuffer>)())) });
  Font.registerFallback((t, family) => (seen.push(family), t.includes('₹') ? ['Lazy'] : undefined));
  const draw = async (...kids: any[]) => parse(await renderToBuffer(h(Document, null, h(Page, null, ...kids)))).all;
  try {
    // first needed inside a render prop: too late to load, but not an error
    const late = h(Text, { render: ({ totalPages }: any) => (totalPages > 1 ? '₹' : 'x') });
    await draw(h(Text, null, 'Plain'), late, h(View, { break: true }));
    assert.equal(loads, 0);
    assert.match(await draw(h(Text, null, 'Total ₹')), /FontFile2/);
    assert.equal(loads, 1);
    assert.deepEqual([...new Set(seen)], ['Helvetica']);
  } finally {
    Font.registerFallback(undefined);
  }
});

test('a fallback font keeps the baseline of a line with a set height', () => {
  const y = (fontFamily: any, t: string) => {
    const pdf = renderSync(h(Document, null, h(Page, null, h(Text, { style: { fontFamily, lineHeight: 1.2 } }, t))));
    return /1 0 0 1 \S+ (\S+) Tm|\S+ (\S+) Td/.exec(parse(pdf).all)?.slice(1).find(Boolean);
  };
  assert.ok(y('Helvetica', 'x'));
  assert.equal(y(['Helvetica', 'Rupee'], '₹'), y('Helvetica', 'x'));
});

test('shaped text copies in reading order, without stray characters', { skip: !existsSync(UNI) || !hasPoppler }, async () => {
  await enableShaping();
  Font.register({ family: 'Copy', src: readFileSync(UNI) });
  // the vowel sign is drawn before its letter, and is the same glyph in both syllables
  const words = ['\u0930\u0935\u093f', '\u0932\u093f\u090f'];
  const pdf = await renderToBuffer(h(Document, null, h(Page, null, ...words.map((w) => h(Text, { style: { fontFamily: 'Copy' } }, w)))));
  for (const w of words) assert.ok(textOf(pdf).replaceAll('\u200b', '').includes(w), w);
  // a viewer shows a code without text as a control character
  const codes = [...parse(pdf).all.matchAll(/<([0-9a-f]{4})><[0-9a-f]+>/gi)].map((m) => m[1]);
  assert.ok(new Set(codes).size >= 6);
});

test('a link without an address is underlined too', () => {
  const draw = (src?: string) => parse(renderSync(h(Document, null, h(Page, null, h(Link, { src }, 'site'))))).all;
  const colour = /0 0 1 (rg|RG)/;
  assert.match(draw('https://a.b'), colour);
  assert.match(draw(''), colour);
});

test('a long run of spaces typed as a line break keeps the next words on their own line', () => {
  // One-line address fields: people add spaces until the next part lands on a new line.
  const lines = (text: string) => {
    const pdf = renderSync(h(Document, null, h(Page, null, h(View, { style: { width: 130 } }, h(Text, { style: { fontSize: 10 } }, text)))));
    const out: string[] = [];
    for (const [, dy, t] of parse(pdf).all.matchAll(/\S+ (\S+) Td \((.*?)\)Tj/g)) {
      if (!out.length || +dy < 0) out.push(t);
      else out[out.length - 1] += ` ${t}`;
    }
    return out.map((l) => l.replace(/ +/g, ' '));
  };
  const typed = `Consultant${' '.repeat(40)}Reg No: 123${' '.repeat(20)}Income Tax and GST`;
  assert.deepEqual(lines(typed), ['Consultant', 'Reg No: 123', 'Income Tax and GST']);
  // without a short line before it, a run is still only a gap
  assert.deepEqual(lines(`Reg No: 123${' '.repeat(5)}Income`), ['Reg No: 123 Income']);
});
