// Browser, edge and worker entry. Compression uses the platform's own
// CompressionStream, so no compression library is shipped at all.

import { render as core, sketch, type Env, type RenderOptions } from './core.ts';
import { _zlib, safeFilename } from './common.ts';
import type { Shrink } from './image.ts';
import { fail, type P } from './util.ts';

export * from './common.ts';
import { setShaperLoader } from './shape.ts';

// harfbuzzjs is optional: found when installed, loaded only for text that needs it
const HB = 'harfbuzzjs';
setShaperLoader(() => import(/* @vite-ignore */ /* webpackIgnore: true */ HB));
export type { RenderOptions } from './core.ts';

const pipe = (d: Uint8Array, s: CompressionStream | DecompressionStream): Promise<Uint8Array> =>
  new Response(new Blob([d as BlobPart]).stream().pipeThrough(s)).arrayBuffer().then((b) => new Uint8Array(b));

const native = () => typeof CompressionStream !== 'undefined';
const zlib = () => _zlib() || fail('this browser has no CompressionStream; see enableCompression');

const b64 = (s: string): Uint8Array => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export const load = (src: any): P<Uint8Array> => {
  if (typeof src === 'function') return load(src());
  if (src && typeof src.then === 'function') return src.then(load);
  if (src instanceof Uint8Array) return src;
  if (src instanceof ArrayBuffer) return new Uint8Array(src);
  if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
  if (typeof Blob !== 'undefined' && src instanceof Blob) return src.arrayBuffer().then((b) => new Uint8Array(b));
  if (typeof src === 'string') {
    const m = /^data:[^,]*?(;base64)?,/.exec(src);
    if (m) return m[1] ? b64(src.slice(m[0].length)) : new TextEncoder().encode(decodeURIComponent(src.slice(m[0].length)));
    return get(src);
  }
  if (src && (src.uri || src.url)) return get(src.uri || src.url, src);
  return fail('unsupported source ' + String(src));
};

const get = (url: string, o: any = {}): Promise<Uint8Array> =>
  fetch(url, { method: o.method, headers: o.headers, body: o.body, credentials: o.credentials }).then((r) =>
    r.ok ? r.arrayBuffer().then((b) => new Uint8Array(b)) : fail(`${r.status} loading ${url}`),
  );

/** Downsample with the browser's own image engine (no codec shipped). */
const shrink: Shrink | undefined =
  typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined'
    ? (raw, jpg, w, h, q) =>
        createImageBitmap(new Blob([raw as BlobPart]), { resizeWidth: w, resizeHeight: h, resizeQuality: 'high', imageOrientation: 'none' } as ImageBitmapOptions)
          .then((bm) => {
            const c = new OffscreenCanvas(w, h);
            c.getContext('2d')!.drawImage(bm, 0, 0);
            bm.close();
            return c.convertToBlob({ type: jpg ? 'image/jpeg' : 'image/png', quality: q });
          })
          .then((b) => b.arrayBuffer())
          .then((b) => new Uint8Array(b), () => undefined)
    : undefined;

const env: Env = {
  crypto: {
    random: n => crypto.getRandomValues(new Uint8Array(n)),
    async hash(bits, data) {
      if (!crypto.subtle) return fail('PDF encryption requires HTTPS or localhost');
      return new Uint8Array(await crypto.subtle.digest('SHA-' + bits, data as BufferSource));
    },
    async cbc(key, iv, data, pad) {
      if (!crypto.subtle) return fail('PDF encryption requires HTTPS or localhost');
      const k = await crypto.subtle.importKey('raw', key as BufferSource, 'AES-CBC', false, ['encrypt']);
      const bytes = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: iv as BufferSource }, k, data as BufferSource));
      // Web Crypto always adds a padding block to block-aligned inputs.
      return pad ? bytes : bytes.subarray(0, data.length);
    },
  },
  deflate: (d) => native() ? pipe(d, new CompressionStream('deflate')) : zlib().then((z) => z.zlibSync(d)),
  inflate: (d) => native() ? pipe(d, new DecompressionStream('deflate')) : zlib().then((z) => z.unzlibSync(d)),
  load,
  shrink,
};

type Doc = unknown;
type Source = Doc | Uint8Array | Blob;

/** Render to bytes. */
// async, so an element that throws rejects the promise instead of throwing at the caller
export const render = async (doc: Doc, opts?: RenderOptions): Promise<Uint8Array> => core(doc, env, opts);

/** @internal laid-out pages for featherpdf/preview */
export const _sketch = (doc: Doc, opts?: RenderOptions) => Promise.resolve(sketch(doc, env, opts));

export const toBlob = (doc: Doc, opts?: RenderOptions): Promise<Blob> =>
  render(doc, opts).then((b) => new Blob([b as BlobPart], { type: 'application/pdf' }));

const isBytes = (x: unknown): x is Uint8Array | Blob => x instanceof Uint8Array || (typeof Blob !== 'undefined' && x instanceof Blob);

/** A named File: upload it with FormData and the server sees the real name, not "blob". */
export const toFile = (doc: Source, filename?: string | null): Promise<File> => {
  const name = safeFilename(filename);
  return Promise.resolve(isBytes(doc) ? doc : render(doc, { filename: name })).then(
    (b) => new File([b as BlobPart], name, { type: 'application/pdf' }),
  );
};

/** Save to the user's device under `filename`. Accepts an element, bytes or a Blob. */
export const download = (doc: Source, filename?: string | null): Promise<void> =>
  toFile(doc, filename).then((f) => {
    const url = URL.createObjectURL(f);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });

/**
 * Open in a new tab. The tab opens straight away (inside the click, so popup
 * blockers allow it) and shows `filename` as its title instead of a blob id.
 */
export const open = (doc: Source, filename?: string | null): Promise<void> => {
  const win = window.open('', '_blank');
  return toFile(doc, filename).then((f) => {
    const url = URL.createObjectURL(f);
    if (win) win.location.href = url;
    else location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 600000);
  });
};

/** react-pdf compatible: pdf(<Doc />).toBlob() */
export const pdf = (doc?: Doc) => {
  let d = doc;
  return {
    updateContainer: (next: Doc) => void (d = next),
    toBlob: () => toBlob(d),
    toBuffer: () => render(d),
    toFile: (filename?: string) => toFile(d, filename),
  };
};
