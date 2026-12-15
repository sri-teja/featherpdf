import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { Document, Page, Text, renderSync } from '../src/node.ts';
import { _sketch, render } from '../src/index.ts';
import { h } from './helpers.ts';

const settings = {
  ownerPassword: 'example-owner',
  permissions: { printing: 'highResolution', copying: true, modifying: false, annotating: false, contentAccessibility: true },
};
const doc = (props: object) => h(Document, { title: 'Sample', ...props }, h(Page, null, h(Text, null, 'Example text')));
const poppler = spawnSync('pdfinfo', ['-v']).status === 0;

test('unprotected documents stay plain and empty strings take no line', () => {
  const renderLine = (value: unknown) => renderSync(h(Document, null, h(Page, null,
    h(Text, null, 'GSTIN'), h(Text, null, value), h(Text, null, 'Phone'))));
  const plain = renderLine(null);
  assert.ok(!plain.includes('/Encrypt'));
  assert.deepEqual(renderLine(''), plain);
  assert.notDeepEqual(renderLine('PAN'), plain);
  assert.notDeepEqual(renderLine('\n'), plain);
});

test('passwords are not exposed through preview metadata and missing owner credentials fail closed', async () => {
  const sketch = await _sketch(doc(settings));
  assert.deepEqual(sketch.meta, { title: 'Sample' });
  assert.throws(() => renderSync(doc({ permissions: settings.permissions })), /ownerPassword/);
  assert.throws(() => renderSync(doc({ ownerPassword: 'same', userPassword: 'same' })), /distinct/);
});

for (const [name, generate] of Object.entries({ Node: renderSync, WebCrypto: render })) {
  test(name + ' protects output with fresh keys and the requested permission mask', async () => {
    const pdf = Buffer.from(await generate(doc(settings)));
    assert.ok(pdf.includes('/R 6/Length 256'));
    assert.ok(pdf.includes('/P -1324/'));
    assert.ok(!pdf.includes(settings.ownerPassword));
    assert.notDeepEqual(pdf, Buffer.from(await generate(doc(settings))));
    if (poppler) {
      const info = spawnSync('pdfinfo', ['-'], { input: pdf });
      assert.equal(info.status, 0, info.stderr.toString());
      assert.match(info.stdout.toString(), /print:yes copy:yes change:no addNotes:no algorithm:AES-256/);
      assert.match(info.stdout.toString(), /Title:\s+Sample/);
    }
  });
  test(name + ' accepts the owner and user credentials and rejects a wrong password', { skip: !poppler }, async () => {
    const input = await generate(doc({ ...settings, userPassword: 'example-reader' }));
    for (const args of [['-opw', settings.ownerPassword], ['-upw', 'example-reader']]) {
      const result = spawnSync('pdftotext', [...args, '-', '-'], { input });
      assert.equal(result.status, 0, result.stderr.toString());
      assert.match(result.stdout.toString(), /Example text/);
    }
    assert.notEqual(spawnSync('pdfinfo', ['-upw', 'incorrect', '-'], { input }).status, 0);
  });
}
