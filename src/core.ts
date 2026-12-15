// The pipeline: elements -> boxes -> load fonts and images -> paginate,
// lay out, draw -> bytes. Platform specifics (compression, loading) come in
// through `Env`, so the same core runs in browsers, Node, Bun, Deno and Workers.

import { protect, type Primitives, type SecurityOptions } from './security.ts';
import { Ctx, walk, type Box, type FontRef } from './build.ts';
import { stdFace, type Face } from './face.ts';
import { cached, decode, imageKey, type Codec, type Shrink } from './image.ts';
import { pick, type FontEntry } from './registry.ts';
import { loadShaper } from './shape.ts';
import { pageSize, record, write, type Meta, type Sketch } from './render.ts';
import { all, fail, then, type P } from './util.ts';

export interface Env extends Codec {
  load: (src: unknown) => P<Uint8Array>;
  shrink?: Shrink;
  crypto?: Primitives;
}

export interface RenderOptions {
  /** Used as the document title when the Document has none, so viewers show it instead of a blob id. */
  filename?: string;
  /**
   * Images are downsampled to this many dots per inch of their printed size
   * (default 300, print quality). Images already at or below it are copied as is.
   * `false` keeps every image untouched.
   */
  dpi?: number | false;
  /** JPEG quality for downsampled photos, 0-1 (default 0.85). */
  quality?: number;
}

const toBytes = (x: Uint8Array | ArrayBuffer): Uint8Array => (x instanceof Uint8Array ? x : new Uint8Array(x));

export const loadFont = (e: FontEntry, env: Env): P<Face> => {
  if (e.face) return e.face;
  if (e.loading) return e.loading;
  const src = typeof e.src === 'function' ? e.src() : e.src;
  const r = then(typeof src === 'string' ? env.load(src) : (src as P<Uint8Array | ArrayBuffer>), (b) => (e.face = e.parse(toBytes(b))));
  if (r instanceof Promise) e.loading = r.finally(() => (e.loading = undefined));
  return r;
};

let warned = false;

export const title = (filename?: string) => filename?.replace(/\.pdf$/i, '');

export const render = (el: unknown, env: Env, opts: RenderOptions = {}): P<Uint8Array> =>
  then(prepare(el, env, opts), ({ ctx, meta, pages, security }) =>
    then(protect(security, env.crypto), protection =>
      then(write(ctx, meta, pages, env, opts.dpi ?? 300, opts.quality ?? 0.85), ({ w, root, info }) => w.out(root, info, env.deflate, protection))),
  );

/** Pages laid out and recorded as drawing steps, for an on-screen preview (no PDF is built). */
export const sketch = (el: unknown, env: Env, opts: RenderOptions = {}): P<Sketch> =>
  then(prepare(el, env, opts), ({ ctx, meta, pages }) => ({ ...record(ctx, pages), meta }));

/** Walk the elements and load every font and image the document uses. */
const prepare = (el: unknown, env: Env, opts: RenderOptions): P<{ ctx: Ctx; meta: Meta; pages: Box[]; security: SecurityOptions }> => {
  const ctx = new Ctx();
  let meta: Meta = {};
  let security: SecurityOptions = {};
  const pages: Box[] = [];
  const page = (t: string, p: Record<string, any>) => {
    if (t.toLowerCase() !== 'page') fail(`<Document> children must be <Page>, got <${t}>`);
    ctx.pageWidth = pageSize(p)[0];
    pages.push(ctx.box(t, p, {})!);
  };
  walk(
    el,
    (t, p) => {
      if (t.toLowerCase() === 'document') {
        const { ownerPassword, userPassword, permissions, children, ...metadata } = p;
        security = { ownerPassword, userPassword, permissions };
        meta = metadata;
        walk(p.children, page, () => {});
      } else page(t, p);
    },
    () => {},
  );
  if (!meta.title && opts.filename) meta = { ...meta, title: title(opts.filename) };

  // load what the document uses: custom fonts and images, in parallel
  const forks = new Map<FontEntry, Face>();
  const jobs: P<unknown>[] = [];
  const use = (f: FontRef, e: FontEntry, face: Face) => {
    let k = forks.get(e);
    if (!k) forks.set(e, (k = face.fork()));
    f.face = k;
  };
  for (const f of ctx.fonts.values()) {
    const e = pick(f.family, f.w, f.i);
    if (!e) f.face = stdFace(f.family, f.w >= 600, f.i) || fail(`font family "${f.family}" is not registered`);
    else jobs.push(then(loadFont(e, env), (face) => use(f, e, face)));
  }
  ctx.late = (f) => {
    const e = pick(f.family, f.w, f.i);
    if (!e) f.face = stdFace(f.family, f.w >= 600, f.i) || fail(`font family "${f.family}" is not registered`);
    else if (e.face) use(f, e, e.face);
    else fail(`font "${f.family}" is only used inside a render prop; use it once elsewhere so it loads`);
  };
  if (ctx.cx)
    jobs.push(
      then(loadShaper(), (ok) => {
        if (!ok && !warned) (warned = true), console.warn('featherpdf: install harfbuzzjs to draw Indic, Arabic and other joined scripts correctly');
      }),
    );
  for (const r of ctx.imgs.values()) {
    const src = r.src;
    let job: P<unknown>;
    try {
      job = then(cached(imageKey(src), () => then(env.load(src), (b) => decode(b, env))), (img) => (r.img = img));
    } catch (e) {
      job = Promise.reject(e);
    }
    // a broken image should not cost the whole document (react-pdf skips it too)
    jobs.push(job instanceof Promise ? job.catch((e) => console.warn('featherpdf: image skipped:', (e as Error).message)) : job);
  }
  return then(all(jobs), () => ({ ctx, meta, pages, security }));
};
