// Node entry (Express, Fastify, plain http). Uses zlib synchronously: with
// buffer or file inputs a whole render runs without yielding to the event loop.

import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { deflateSync, inflateSync } from 'node:zlib';
import { contentDisposition, safeFilename } from './common.ts';
import { render as core, type Env, type RenderOptions } from './core.ts';
import type { Shrink } from './image.ts';
import { fail, isP, type P } from './util.ts';

export * from './common.ts';
import { setShaperLoader } from './shape.ts';

// harfbuzzjs is optional: found when installed, loaded only for text that needs it
const HB = 'harfbuzzjs';
setShaperLoader(() => import(/* @vite-ignore */ /* webpackIgnore: true */ HB));
export type { RenderOptions } from './core.ts';

const u8 = (b: Buffer | Uint8Array) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);

export const load = (src: any): P<Uint8Array> => {
  if (typeof src === 'function') return load(src());
  if (src && typeof src.then === 'function') return src.then(load);
  if (src instanceof Uint8Array) return src;
  if (src instanceof ArrayBuffer) return new Uint8Array(src);
  if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
  if (typeof src === 'string') {
    const m = /^data:[^,]*?(;base64)?,/.exec(src);
    if (m) return u8(Buffer.from(m[1] ? src.slice(m[0].length) : decodeURIComponent(src.slice(m[0].length)), m[1] ? 'base64' : 'utf8'));
    if (/^https?:\/\//i.test(src)) return get(src);
    return u8(readFileSync(src.startsWith('file://') ? new URL(src) : src));
  }
  if (src && (src.uri || src.url)) return get(src.uri || src.url, src);
  return fail('unsupported source ' + String(src));
};

const get = (url: string, o: any = {}): Promise<Uint8Array> =>
  fetch(url, { method: o.method, headers: o.headers, body: o.body }).then((r) =>
    r.ok ? r.arrayBuffer().then((b) => new Uint8Array(b)) : fail(`${r.status} loading ${url}`),
  );

// Downsampling uses sharp when the app has it installed; without it images are kept as they are.
let sharp: Promise<any> | undefined;
const SHARP = 'sharp';
const shrink: Shrink = (raw, jpg, w, h, q) =>
  (sharp ||= import(SHARP).then((m) => m.default || m, () => null)).then((s) =>
    s
      ? s(raw)
          .resize(w, h, { fit: 'fill' })
          [jpg ? 'jpeg' : 'png'](jpg ? { quality: Math.round(q * 100), mozjpeg: true } : { compressionLevel: 9 })
          .toBuffer()
          .then(u8, () => undefined)
      : undefined,
  );

const env: Env = {
  crypto: {
    random: randomBytes,
    hash: (bits, data) => createHash('sha' + bits).update(data).digest(),
    cbc(key, iv, data, pad) {
      const cipher = createCipheriv('aes-' + key.length * 8 + '-cbc', key, iv);
      cipher.setAutoPadding(pad);
      return Buffer.concat([cipher.update(data), cipher.final()]);
    },
  },
  deflate: (d) => u8(deflateSync(d)),
  inflate: (d) => u8(inflateSync(d)),
  load,
  shrink,
};

type Doc = unknown;

const buf = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength);

/** Render to a Buffer. Resolves on the same tick when nothing needs fetching. */
export const renderToBuffer = (doc: Doc, opts?: RenderOptions): Promise<Buffer> => Promise.resolve(core(doc, env, opts)).then(buf);

/** Fully synchronous render; throws if a font or image has to be fetched over the network. */
export const renderSync = (doc: Doc, opts?: RenderOptions): Buffer => {
  const r = core(doc, env, { dpi: false, ...opts });
  if (isP(r)) fail('renderSync needs local fonts and images; use renderToBuffer for URLs');
  return buf(r as Uint8Array);
};

/**
 * Render to bytes, or to a file when given a path (react-pdf's
 * `ReactPDF.render(doc, filePath, callback?)` works unchanged).
 */
export function render(doc: Doc, opts?: RenderOptions): Promise<Uint8Array>;
export function render(doc: Doc, path: string, cb?: (() => void) | RenderOptions): Promise<Buffer>;
export function render(doc: Doc, a?: string | RenderOptions, b?: (() => void) | RenderOptions): Promise<Uint8Array> {
  if (typeof a !== 'string') return Promise.resolve(core(doc, env, a));
  return renderToFile(doc, a, typeof b === 'object' ? b : undefined).then((r) => (typeof b === 'function' && b(), r));
}

/** react-pdf compatible. */
export const renderToStream = (doc: Doc, opts?: RenderOptions): Promise<Readable> => renderToBuffer(doc, opts).then((b) => Readable.from([b]));

export const renderToFile = (doc: Doc, path: string, opts?: RenderOptions): Promise<Buffer> =>
  renderToBuffer(doc, opts).then((b) => (writeFileSync(path, b), b));

interface Res {
  setHeader(name: string, value: string | number): unknown;
  end(b: Buffer): unknown;
  headersSent?: boolean;
}

/**
 * Send a PDF from Express (or any Node http response) under `filename`.
 * `inline: true` opens it in the browser tab instead of downloading.
 */
export const sendPdf = (res: Res, doc: Doc | Uint8Array, filename?: string | null, o: { inline?: boolean } = {}): Promise<void> => {
  const name = safeFilename(filename);
  return Promise.resolve(doc instanceof Uint8Array ? doc : renderToBuffer(doc, { filename: name })).then((b) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', b.byteLength);
    res.setHeader('Content-Disposition', contentDisposition(name, o.inline));
    res.end(b instanceof Buffer ? b : buf(b));
  });
};

export const pdf = (doc?: Doc) => {
  let d = doc;
  return {
    updateContainer: (next: Doc) => void (d = next),
    toBuffer: () => renderToBuffer(d),
    toString: () => renderToBuffer(d).then((b) => b.toString('latin1')),
  };
};

import { Document, Font, Image, Link, Page, StyleSheet, Text, View } from './common.ts';
/** `import ReactPDF from 'featherpdf'` works like react-pdf's default export. */
export default { render, renderToBuffer, renderToStream, renderToFile, renderSync, pdf, sendPdf, Document, Page, View, Text, Image, Link, StyleSheet, Font };
