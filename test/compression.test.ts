import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';
import { Document, enableCompression, Image, Page, render, Text } from '../src/index.ts';
import { h, parse } from './helpers.ts';

const logo = readFileSync(new URL('../bench/fixtures/logo.png', import.meta.url));
const doc = () => h(Document, null, h(Page, { size: 'A5' }, h(Image, { src: new Uint8Array(logo), style: { width: 60 } }), h(Text, null, 'Hello')));

test('browsers without CompressionStream use the library from enableCompression', async () => {
  let loads = 0;
  const calls = { zip: 0, unzip: 0 };
  const zlib = {
    zlibSync: (d: Uint8Array) => (calls.zip++, new Uint8Array(deflateSync(d))),
    unzlibSync: (d: Uint8Array) => (calls.unzip++, new Uint8Array(inflateSync(d))),
  };
  const g = globalThis as any;
  const { CompressionStream: C, DecompressionStream: D } = g;
  delete g.CompressionStream;
  delete g.DecompressionStream;
  try {
    await assert.rejects(render(doc()), /enableCompression/);
    enableCompression(async () => (loads++, zlib));
    const pdf = parse(await render(doc()));
    assert.equal(pdf.pages, 1);
    assert.ok(calls.zip > 0 && calls.unzip > 0);
  } finally {
    Object.assign(g, { CompressionStream: C, DecompressionStream: D });
  }
  loads = 0;
  await render(doc());
  assert.equal(loads, 0, 'not loaded when the browser has CompressionStream');
});
