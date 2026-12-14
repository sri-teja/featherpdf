/// <reference types="node" />
import type { Readable } from 'node:stream';
import type { RenderOptions } from './common.js';
export * from './common.js';

type Doc = unknown;

export declare const render: (doc: Doc, opts?: RenderOptions) => Promise<Uint8Array>;
/** Render to a Buffer. */
export declare const renderToBuffer: (doc: Doc, opts?: RenderOptions) => Promise<Buffer>;
/** Fully synchronous; throws if a font or image must be fetched over the network. */
export declare const renderSync: (doc: Doc, opts?: RenderOptions) => Buffer;
export declare const renderToStream: (doc: Doc, opts?: RenderOptions) => Promise<Readable>;
export declare const renderToFile: (doc: Doc, path: string, opts?: RenderOptions) => Promise<Buffer>;
/** Send a PDF from Express or any Node http response. `inline: true` opens it in the tab. */
export declare const sendPdf: (
  res: { setHeader(name: string, value: string | number): unknown; end(b: Buffer): unknown },
  doc: Doc | Uint8Array,
  filename?: string | null,
  opts?: { inline?: boolean },
) => Promise<void>;
export declare const load: (src: unknown) => Uint8Array | Promise<Uint8Array>;
export declare const pdf: (doc?: Doc) => {
  updateContainer(doc: Doc): void;
  toBuffer(): Promise<Buffer>;
  toString(): Promise<string>;
};
