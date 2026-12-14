/// <reference types="node" />
import type { Readable } from 'node:stream';
import type { RenderOptions } from './common.js';
export * from './common.js';
import { Document, Page, View, Text, Image, Link, StyleSheet, Font } from './common.js';

type Doc = unknown;

/** Render to bytes, or to a file when given a path (react-pdf's `ReactPDF.render(doc, filePath)`). */
export declare function render(doc: Doc, opts?: RenderOptions): Promise<Uint8Array>;
export declare function render(doc: Doc, path: string, cb?: (() => void) | RenderOptions): Promise<Buffer>;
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

declare const ReactPDF: {
  render: typeof render; renderToBuffer: typeof renderToBuffer; renderToStream: typeof renderToStream; renderToFile: typeof renderToFile;
  renderSync: typeof renderSync; pdf: typeof pdf; sendPdf: typeof sendPdf;
  Document: typeof Document; Page: typeof Page; View: typeof View; Text: typeof Text; Image: typeof Image; Link: typeof Link; StyleSheet: typeof StyleSheet; Font: typeof Font;
};
export default ReactPDF;
