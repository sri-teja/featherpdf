// Phones store photos sideways with an EXIF tag that says how to turn them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import sharp from 'sharp';
import { sketch } from '../src/core.ts';
import { Document, Image, load, Page, renderToBuffer } from '../src/node.ts';
import { deflateSync, inflateSync } from 'node:zlib';
import { h, parse } from './helpers.ts';

const hasPoppler = (() => {
  try {
    execFileSync('pdftoppm', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const W = 640;
const H = 320;
const COLORS = { tl: [220, 30, 30], tr: [30, 180, 30], bl: [30, 30, 220], br: [230, 210, 30] };
const upright = (x: number, y: number) => COLORS[`${y < H / 2 ? 't' : 'b'}${x < W / 2 ? 'l' : 'r'}` as keyof typeof COLORS];

// where the pixel stored at column c, row r belongs in the upright picture (EXIF orientations 1-8)
const PLACE: ((c: number, r: number) => [number, number])[] = [
  (c, r) => [c, r], (c, r) => [W - 1 - c, r], (c, r) => [W - 1 - c, H - 1 - r], (c, r) => [c, H - 1 - r],
  (c, r) => [r, c], (c, r) => [W - 1 - r, c], (c, r) => [W - 1 - r, H - 1 - c], (c, r) => [r, H - 1 - c],
];

const exif = (o: number, le: boolean) => {
  const t = Buffer.alloc(26);
  const w16 = (v: number, p: number) => (le ? t.writeUInt16LE(v, p) : t.writeUInt16BE(v, p));
  const w32 = (v: number, p: number) => (le ? t.writeUInt32LE(v, p) : t.writeUInt32BE(v, p));
  t.write(le ? 'II' : 'MM');
  w16(42, 2), w32(8, 4), w16(1, 8), w16(0x0112, 10), w16(3, 12), w32(1, 14), w16(o, 18);
  const body = Buffer.concat([Buffer.from('Exif\0\0'), t]);
  return Buffer.concat([Buffer.from([0xff, 0xe1, 0, body.length + 2]), body]);
};

const photo = async (o: number, le = true) => {
  const [w, ht] = o > 4 ? [H, W] : [W, H];
  const px = Buffer.alloc(w * ht * 3);
  for (let r = 0; r < ht; r++) for (let c = 0; c < w; c++) px.set(upright(...PLACE[o - 1](c, r)), (r * w + c) * 3);
  const jpg = await sharp(px, { raw: { width: w, height: ht, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  return Buffer.concat([jpg.subarray(0, 2), exif(o, le), jpg.subarray(2)]);
};

const page = (src: Uint8Array) => h(Document, null, h(Page, { size: [200, 200] }, h(Image, { src, style: { width: 160 } })));

const checkPicture = async (pdf: Uint8Array, name: string) => {
  const ppm = execFileSync('pdftoppm', ['-r', '72', '-singlefile', '-png', '-'], { input: pdf, maxBuffer: 1e8 });
  const { data, info } = await sharp(ppm).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
  // 160 pt wide and 80 pt tall, from the top left corner
  for (const [k, x, y] of [['tl', 20, 15], ['tr', 140, 15], ['bl', 20, 65], ['br', 140, 65]] as const)
    at(x, y).forEach((v, i) => assert.ok(Math.abs(v - COLORS[k][i]) < 20, `${name} ${k}: got ${at(x, y)}, want ${COLORS[k]}`));
  assert.deepEqual(at(80, 90), [255, 255, 255], `${name}: laid out at its upright height`);
};

for (let o = 1; o <= 8; o++)
  test(`JPEG with EXIF orientation ${o} prints upright`, { skip: !hasPoppler }, async () => {
    const src = await photo(o);
    await checkPicture(await renderToBuffer(page(src), { dpi: false }), 'as stored');
    const small = await renderToBuffer(page(src), { dpi: 72 });
    assert.match(parse(small).all, o > 4 ? /\/Width 80\/Height 160/ : /\/Width 160\/Height 80/, 'downsampled without distortion');
    await checkPicture(small, 'downsampled');
    await checkPicture(await renderToBuffer(page(await photo(o, false)), { dpi: false }), 'big-endian EXIF');
  });

test('the preview turns the photo once and leaves the source file alone', async () => {
  const src = await photo(6);
  const before = Buffer.from(src);
  const env = { deflate: (d: Uint8Array) => new Uint8Array(deflateSync(d)), inflate: (d: Uint8Array) => new Uint8Array(inflateSync(d)), load };
  const sk = await sketch(page(src), env, { dpi: false });
  assert.ok(sk.pages[0].ops.some((o) => typeof o === 'string' && /(^|\n)0 -80 160 0 0 200 cm/.test(o)));
  // the browser turns photos by itself, so the copy it decodes must not ask for it
  const [img] = sk.imgs.values();
  assert.equal((await sharp(img.raw).metadata()).orientation, 1);
  assert.ok(src.equals(before));
});

test('damaged or out of range orientation tags are ignored', async () => {
  for (const o of [0, 9, 255]) {
    const jpg = Buffer.concat([(await photo(1)).subarray(0, 2), exif(o, true), (await photo(1)).subarray(2)]);
    assert.match(parse(await renderToBuffer(page(jpg), { dpi: false })).all, /160 0 0 80 0 120 cm/);
  }
  const cut = Buffer.from(await photo(6));
  cut.writeUInt32LE(0xffffff00, 2 + 10 + 4); // directory offset far past the end
  assert.match(parse(await renderToBuffer(page(cut), { dpi: false })).all, /160 0 0 320 0 -120 cm/);
});
