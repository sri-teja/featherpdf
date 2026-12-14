// Generates the benchmark images (our own synthetic pictures, no third-party assets).
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array) => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (t: string, d: Uint8Array) => {
  const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); Buffer.from(d).copy(b, 8);
  b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b;
};
export const png = (w: number, h: number, ch: 3 | 4, px: (x: number, y: number) => number[]) => {
  const raw = Buffer.alloc(h * (w * ch + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px(x, y).forEach((v, k) => (raw[y * (w * ch + 1) + 1 + x * ch + k] = v));
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = ch === 4 ? 6 : 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]);
};

if (import.meta.main) {
  // logo: a lime rounded badge with a transparent background (RGBA)
  writeFileSync('bench/fixtures/logo.png', png(480, 160, 4, (x, y) => {
    const dx = Math.max(0, Math.abs(x - 240) - 160), dy = Math.max(0, Math.abs(y - 80) - 40);
    const inside = Math.hypot(dx, dy) < 36;
    return inside ? [228, 242, 34, 255] : [0, 0, 0, 0];
  }));
  // photo: smooth gradients with grain, saved as JPEG by macOS sips
  let s = 7;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  writeFileSync(join(tmpdir(), 'featherpdf-photo.png'), png(1200, 800, 3, (x, y) => {
    const n = rnd() * 24;
    return [120 + 100 * Math.sin(x / 140) + n, 110 + 80 * Math.cos(y / 90) + n, 160 + 60 * Math.sin((x + y) / 200) + n].map((v) => Math.max(0, Math.min(255, v | 0)));
  }));
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', join(tmpdir(), 'featherpdf-photo.png'), '--out', 'bench/fixtures/photo.jpg'], { stdio: 'ignore' });
  console.log('fixtures written');
}
