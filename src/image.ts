// Images, the usual cause of bloated PDFs. Rules:
// - JPEG is copied byte for byte (never re-encoded), minus EXIF, XMP, ICC,
//   embedded thumbnails and comments, which can be most of a phone photo.
//   The EXIF rotation is read first and applied when the photo is drawn.
// - Opaque PNG data is copied straight in: PDF reads PNG's own compressed rows.
// - PNG with transparency is split into colour + alpha once; a fully opaque
//   alpha channel is dropped and grey-only colour is stored as one channel.
// - The same picture is stored once per document, and prepared images are
//   cached between renders, so a logo on 10,000 documents is processed once.

import type { Deflate, Writer } from './pdf.ts';
import { concat, fail, fnv, then, type P } from './util.ts';

export interface Img {
  /** size as shown, after the EXIF rotation */
  w: number;
  h: number;
  /** EXIF orientation, when it is not the usual 1 */
  o?: number;
  d: string;
  /** a palette's colour table as written inside `d`: emitted as an object of its own, so encryption covers its string */
  pal?: string;
  b: Uint8Array;
  m?: { d: string; b: Uint8Array };
  /** original file (rotation tag cleared), kept so the image can be downsampled to its printed size */
  raw?: Uint8Array;
  jpg?: boolean;
  small?: Map<string, P<Img>>;
}

/** Re-encode an image at a smaller pixel size; undefined when the platform can't. */
export type Shrink = (raw: Uint8Array, jpg: boolean, w: number, h: number, quality: number) => P<Uint8Array | undefined>;

export interface Codec {
  deflate: Deflate;
  inflate: (d: Uint8Array) => P<Uint8Array>;
}

const u16 = (b: Uint8Array, p: number) => (b[p] << 8) | b[p + 1];
const u32 = (b: Uint8Array, p: number) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;

const XO = '/Type/XObject/Subtype/Image';

export const emitImg = (w: Writer, i: Img): number => {
  const m = i.m ? `/SMask ${w.stream(i.m.d, i.m.b, false)} 0 R` : '';
  return w.stream((i.pal ? i.d.replace(i.pal, ' ' + w.put(i.pal) + ' 0 R') : i.d) + m, i.b, false);
};

/** Where an APP1 segment (at p, ending at end) keeps the low byte of its EXIF orientation; 0 when it has none. */
const orientationAt = (b: Uint8Array, p: number, end: number): number => {
  const t = p + 10; // TIFF header, after the marker, length and "Exif\0\0"
  end = Math.min(end, b.length);
  if (t + 8 > end || u32(b, p + 4) !== 0x45786966) return 0;
  const le = b[t] === 0x49;
  const n16 = (q: number) => (le ? b[q] | (b[q + 1] << 8) : u16(b, q));
  const n32 = (q: number) => (le ? n16(q) + n16(q + 2) * 65536 : u32(b, q));
  const ifd = t + n32(t + 4);
  if (ifd + 2 > end) return 0;
  for (let i = n16(ifd), e = ifd + 2; i-- && e + 12 <= end; e += 12) if (n16(e) === 0x0112) return e + (le ? 8 : 9);
  return 0;
};

const jpeg = (b: Uint8Array): Img => {
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  let p = 2;
  let w = 0;
  let h = 0;
  let c = 3;
  let adobe = false;
  let at = 0;
  while (p < b.length - 3) {
    if (b[p] !== 0xff) fail('corrupt JPEG');
    const m = b[p + 1];
    if (m === 0xff) {
      p++;
      continue;
    }
    const len = u16(b, p + 2);
    if (m === 0xda) {
      keep.push(b.subarray(p)); // start of scan: the rest is image data
      break;
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      h = u16(b, p + 5);
      w = u16(b, p + 7);
      c = b[p + 9];
    }
    const app = m >= 0xe0 && m <= 0xef;
    if (m === 0xee) adobe = true;
    if (m === 0xe1) at ||= orientationAt(b, p, p + 2 + len);
    // drop APPn (EXIF, XMP, ICC, thumbnails) and comments; keep Adobe for CMYK
    if (!(app && m !== 0xee) && m !== 0xfe) keep.push(b.subarray(p, p + 2 + len));
    p += 2 + len;
  }
  if (!w) fail('JPEG has no frame header');
  const cs = c === 1 ? '/DeviceGray' : c === 4 ? '/DeviceCMYK' : '/DeviceRGB';
  const dec = c === 4 && adobe ? '/Decode[1 0 1 0 1 0 1 0]' : '';
  const img: Img = { w, h, d: `${XO}/Width ${w}/Height ${h}/ColorSpace${cs}/BitsPerComponent 8${dec}/Filter/DCTDecode`, b: concat(keep) };
  if (b[at] > 1 && b[at] < 9 && at) {
    img.o = b[at];
    if (img.o > 4) (img.w = h), (img.h = w);
    // Drawing applies the rotation, so whatever decodes the file next must not apply it again.
    img.raw = b.slice();
    img.raw[at] = 1;
  }
  return img;
};

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Undo PNG row filters (one tight loop per filter type). */
export const unfilter = (raw: Uint8Array, h: number, stride: number, bpp: number): Uint8Array => {
  const out = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const s = y * (stride + 1) + 1;
    const o = y * stride;
    const up = o - stride;
    const row = raw.subarray(s, s + stride);
    if (f === 0 || (f === 2 && !y)) out.set(row, o);
    else if (f === 1) {
      out.set(row.subarray(0, bpp), o);
      for (let x = bpp; x < stride; x++) out[o + x] = row[x] + out[o + x - bpp];
    } else if (f === 2) for (let x = 0; x < stride; x++) out[o + x] = row[x] + out[up + x];
    else if (f === 3)
      for (let x = 0; x < stride; x++) out[o + x] = row[x] + (((x >= bpp ? out[o + x - bpp] : 0) + (y ? out[up + x] : 0)) >> 1);
    else
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? out[o + x - bpp] : 0;
        const b = y ? out[up + x] : 0;
        out[o + x] = row[x] + paeth(a, b, y && x >= bpp ? out[up + x - bpp] : 0);
      }
  }
  return out;
};

/** Pick None/Sub/Up per row (smallest sum of residuals), PNG-style, then deflate. */
const pack = (px: Uint8Array, h: number, stride: number, bpp: number, deflate: Deflate): P<Uint8Array> => {
  const out = new Uint8Array(h * (stride + 1));
  const lead = Math.min(bpp, stride);
  for (let y = 0; y < h; y++) {
    const r = y * stride;
    const u = r - stride; // the row above
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    // |residual| as a signed byte: v < 128 ? v : 256 - v
    for (let x = 0; x < lead; x++) {
      const v = px[r + x];
      const a = v < 128 ? v : 256 - v;
      s0 += a;
      s1 += a;
      const d2 = y ? (v - px[u + x]) & 255 : v;
      s2 += d2 < 128 ? d2 : 256 - d2;
    }
    if (y)
      for (let x = lead; x < stride; x++) {
        const v = px[r + x];
        s0 += v < 128 ? v : 256 - v;
        const d1 = (v - px[r + x - bpp]) & 255;
        s1 += d1 < 128 ? d1 : 256 - d1;
        const d2 = (v - px[u + x]) & 255;
        s2 += d2 < 128 ? d2 : 256 - d2;
      }
    else
      for (let x = lead; x < stride; x++) {
        const v = px[r + x];
        const a = v < 128 ? v : 256 - v;
        s0 += a;
        s2 += a;
        const d1 = (v - px[r + x - bpp]) & 255;
        s1 += d1 < 128 ? d1 : 256 - d1;
      }
    const f = s0 <= s1 && s0 <= s2 ? 0 : s1 <= s2 ? 1 : 2;
    const o = y * (stride + 1) + 1;
    out[o - 1] = f;
    if (f === 0 || (f === 2 && !y)) out.set(px.subarray(r, r + stride), o);
    else if (f === 1) {
      for (let x = 0; x < lead; x++) out[o + x] = px[r + x];
      for (let x = lead; x < stride; x++) out[o + x] = px[r + x] - px[r + x - bpp];
    } else for (let x = 0; x < stride; x++) out[o + x] = px[r + x] - px[u + x];
  }
  return deflate(out);
};

const parms = (colors: number, bits: number, w: number) =>
  `/DecodeParms<</Predictor 15/Colors ${colors}/BitsPerComponent ${bits}/Columns ${w}>>/Filter/FlateDecode`;

const png = (b: Uint8Array, z: Codec): P<Img> => {
  let p = 8;
  let w = 0;
  let h = 0;
  let bd = 8;
  let ct = 0;
  let il = 0;
  let plte: Uint8Array | undefined;
  let trns: Uint8Array | undefined;
  const idat: Uint8Array[] = [];
  while (p + 8 <= b.length) {
    const len = u32(b, p);
    const t = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    const d = b.subarray(p + 8, p + 8 + len);
    if (t === 'IHDR') (w = u32(d, 0)), (h = u32(d, 4)), (bd = d[8]), (ct = d[9]), (il = d[12]);
    else if (t === 'PLTE') plte = d;
    else if (t === 'tRNS') trns = d;
    else if (t === 'IDAT') idat.push(d);
    else if (t === 'IEND') break;
    p += 12 + len;
  }
  if (il) fail('interlaced PNGs are not supported; re-save the image without interlacing');
  const data = idat.length === 1 ? idat[0] : concat(idat);
  const ch = ct === 6 ? 4 : ct === 4 ? 2 : ct === 2 ? 3 : 1;
  const colors = ct === 2 || ct === 6 ? 3 : 1;
  let hex = '';
  if (plte) for (const x of plte) hex += x.toString(16).padStart(2, '0');
  const cs = ct === 3 ? `[/Indexed/DeviceRGB ${plte!.length / 3 - 1}<${hex}>]` : colors === 3 ? '/DeviceRGB' : '/DeviceGray';
  const head = `${XO}/Width ${w}/Height ${h}/ColorSpace`;

  if (ct !== 4 && ct !== 6 && !(ct === 3 && trns)) {
    // opaque (or colour-keyed): PDF decodes PNG's own compressed rows directly
    let mask = '';
    if (trns && ct === 0) mask = `/Mask[${u16(trns, 0)} ${u16(trns, 0)}]`;
    if (trns && ct === 2) mask = `/Mask[${[0, 0, 2, 2, 4, 4].map((o) => u16(trns!, o)).join(' ')}]`;
    return { w, h, d: `${head}${cs}/BitsPerComponent ${bd}${parms(ch === 3 ? 3 : 1, bd, w)}${mask}`, pal: ct === 3 ? cs : undefined, b: data };
  }

  return then(z.inflate(data), (raw) => {
    const stride = Math.ceil((w * ch * bd) / 8);
    const px = unfilter(raw, h, stride, Math.max(1, (ch * bd) >> 3));
    const n = w * h;
    const alpha = new Uint8Array(n);
    let opaque = true;
    if (ct === 3) {
      // palette with transparency: colour keeps its indices, alpha comes from tRNS
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++) {
          const bit = x * bd;
          const idx = (px[y * stride + (bit >> 3)] >> (8 - bd - (bit & 7))) & ((1 << bd) - 1);
          const a = idx < trns!.length ? trns![idx] : 255;
          alpha[i] = a;
          if (a !== 255) opaque = false;
        }
      const color = pack(px, h, stride, 1, z.deflate);
      const am = opaque ? undefined : pack(alpha, h, w, 1, z.deflate);
      return then(color, (cb) =>
        then(am as P<Uint8Array | undefined>, (ab) => ({
          w, h, d: `${head}${cs}/BitsPerComponent ${bd}${parms(1, bd, w)}`, pal: cs, b: cb,
          m: ab && { d: `${head}/DeviceGray/BitsPerComponent 8${parms(1, 8, w)}`, b: ab },
        })),
      );
    }
    // grey+alpha or RGBA, 8 or 16 bit: keep the high byte of 16-bit samples
    const step = bd === 16 ? 2 : 1;
    const nc = ch - 1;
    const col = new Uint8Array(n * nc);
    let grey = nc === 3;
    if (nc === 3 && step === 1) {
      // 8-bit RGBA, the common case
      let and = 255;
      for (let i = 0, s = 0, c = 0; i < n; i++, s += 4, c += 3) {
        const r = px[s], g = px[s + 1], b = px[s + 2], a = px[s + 3];
        col[c] = r;
        col[c + 1] = g;
        col[c + 2] = b;
        alpha[i] = a;
        and &= a;
        if (grey && (r !== g || r !== b)) grey = false;
      }
      opaque = and === 255;
    } else
      for (let i = 0, s = 0; i < n; i++) {
        for (let k = 0; k < nc; k++, s += step) col[i * nc + k] = px[s];
        const a = px[s];
        s += step;
        alpha[i] = a;
        if (a !== 255) opaque = false;
        if (grey && (col[i * 3] !== col[i * 3 + 1] || col[i * 3] !== col[i * 3 + 2])) grey = false;
      }
    let cc = nc;
    let cb = col;
    if (grey) {
      cb = new Uint8Array(n);
      for (let i = 0; i < n; i++) cb[i] = col[i * 3];
      cc = 1;
    }
    const color = pack(cb, h, w * cc, cc, z.deflate);
    const am = opaque ? undefined : pack(alpha, h, w, 1, z.deflate);
    return then(color, (c) =>
      then(am as P<Uint8Array | undefined>, (ab) => ({
        w, h, d: `${head}${cc === 3 ? '/DeviceRGB' : '/DeviceGray'}/BitsPerComponent 8${parms(cc, 8, w)}`, b: c,
        m: ab && { d: `${head}/DeviceGray/BitsPerComponent 8${parms(1, 8, w)}`, b: ab },
      })),
    );
  });
};

export const decode = (b: Uint8Array, z: Codec): P<Img> =>
  then(
    b[0] === 0xff && b[1] === 0xd8 ? jpeg(b) : b[0] === 0x89 && b[1] === 0x50 ? png(b, z) : fail('unsupported image format (use JPEG or PNG)'),
    (i) => ({ ...i, raw: i.raw || b, jpg: b[0] === 0xff }),
  );

/**
 * The image at no more than `dpi` for the size it is drawn at (in points).
 * Falls back to the original when it is already small enough or can't be resized.
 */
export const fit = (i: Img, w: number, h: number, dpi: number, q: number, z: Codec, shrink?: Shrink): P<Img> => {
  const tw = Math.ceil((w * dpi) / 72);
  const th = Math.ceil((h * dpi) / 72);
  const s = Math.max(tw / i.w, th / i.h);
  if (!shrink || !i.raw || s > 0.9) return i;
  const pw = Math.max(1, Math.round(i.w * s));
  const ph = Math.max(1, Math.round(i.h * s));
  const key = pw + 'x' + ph + '@' + q;
  const small = (i.small ||= new Map());
  let r = small.get(key);
  if (!r) {
    const side = (i.o || 1) > 4; // stored on its side
    r = then(shrink(i.raw, !!i.jpg, side ? ph : pw, side ? pw : ph, q), (b) =>
      b ? then(decode(b, z), (n) => (n.b.length + (n.m?.b.length || 0) < i.b.length + (i.m?.b.length || 0) ? n : i)) : i,
    );
    small.set(key, r);
  }
  return r;
};

// Prepared images survive between renders: bounded, oldest out first.
const cache = new Map<string, P<Img>>();
const ids = new WeakMap<object, string>();
const MAX = 64;
const MAX_BYTES = 48 << 20;
const sizes = new Map<string, number>();
let held = 0;

const drop = (key: string) => {
  held -= sizes.get(key) || 0;
  sizes.delete(key);
  cache.delete(key);
};

export const imageKey = (src: unknown): string | undefined => {
  if (typeof src === 'string') return src.length > 256 ? 'd' + src.length + ':' + fnv(new TextEncoder().encode(src)) : src;
  if (src && typeof src === 'object') {
    let k = ids.get(src);
    if (!k) {
      const { uri, url = uri, method, headers, body } = src as Record<string, any>;
      // Requests other than a plain download, or with a body, are always sent.
      if (typeof url === 'string') return body || (method && !/^get$/i.test(method)) ? undefined : imageKey(url + (headers ? '\n' + JSON.stringify([...new Headers(headers)]) : ''));
      const b = src instanceof ArrayBuffer ? new Uint8Array(src) : ArrayBuffer.isView(src) ? new Uint8Array(src.buffer, src.byteOffset, src.byteLength) : undefined;
      if (!b) return undefined;
      k = 'b' + b.length + ':' + fnv(b);
      ids.set(src, k);
    }
    return k;
  }
  return undefined;
};

export const cached = (key: string | undefined, make: () => P<Img>): P<Img> => {
  if (key === undefined) return make();
  let x = cache.get(key);
  if (!x) {
    x = make();
    if (cache.size >= MAX) drop(cache.keys().next().value!);
    cache.set(key, x);
    const own = x;
    const keep = (i: Img) => {
      if (cache.get(key) !== own) return;
      const n = i.b.length + (i.m?.b.length || 0) + (i.raw && i.raw !== i.b ? i.raw.length : 0);
      sizes.set(key, n);
      held += n;
      while (held > MAX_BYTES && cache.size) drop(cache.keys().next().value!);
    };
    if (x instanceof Promise) x.then(keep, () => cache.get(key) === own && drop(key));
    else keep(x);
  }
  return x;
};

export const clearImageCache = () => {
  cache.clear();
  sizes.clear();
  held = 0;
};
