import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import sharp from 'sharp';
import { unfilter } from '../src/image.ts';

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

// Filter real pixels with every PNG filter type (row y uses type y % 5), then decode.
test('PNG row filters 0-4 decode exactly', async () => {
  const src = readFileSync(new URL('../bench/fixtures/photo.jpg', import.meta.url));
  for (const ch of [1, 3, 4]) {
    let img = sharp(src).resize(97, 61);
    img = ch === 1 ? img.greyscale() : ch === 4 ? img.ensureAlpha(0.5) : img;
    const px = new Uint8Array(await img.raw().toBuffer());
    const w = 97, h = 61, stride = w * ch;
    const raw = new Uint8Array(h * (stride + 1));
    for (let y = 0; y < h; y++) {
      const f = y % 5;
      raw[y * (stride + 1)] = f;
      for (let x = 0; x < stride; x++) {
        const v = px[y * stride + x];
        const a = x >= ch ? px[y * stride + x - ch] : 0;
        const b = y ? px[(y - 1) * stride + x] : 0;
        const c = y && x >= ch ? px[(y - 1) * stride + x - ch] : 0;
        const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c);
        raw[y * (stride + 1) + 1 + x] = (v - pred) & 255;
      }
    }
    assert.deepEqual(unfilter(raw, h, stride, ch), px, `${ch} channels`);
  }
});
