import type { RenderOptions } from './common.js';
export * from './common.js';

type Doc = unknown;
type Source = Doc | Uint8Array | Blob;

export declare const render: (doc: Doc, opts?: RenderOptions) => Promise<Uint8Array>;
export declare const toBlob: (doc: Doc, opts?: RenderOptions) => Promise<Blob>;
/** A named File: FormData uploads keep the real name instead of "blob". */
export declare const toFile: (doc: Source, filename?: string | null) => Promise<File>;
/** Save to the user's device under `filename`. */
export declare const download: (doc: Source, filename?: string | null) => Promise<void>;
/** Open in a new tab titled `filename`. Call it inside a click handler. */
export declare const open: (doc: Source, filename?: string | null) => Promise<void>;
export declare const load: (src: unknown) => Uint8Array | Promise<Uint8Array>;
/** react-pdf compatible. */
export declare const pdf: (doc?: Doc) => {
  updateContainer(doc: Doc): void;
  toBlob(): Promise<Blob>;
  toBuffer(): Promise<Uint8Array>;
  toFile(filename?: string): Promise<File>;
};
