import type { Face } from './face.ts';
import type { P } from './util.ts';

export type FontSrc = string | Uint8Array | ArrayBuffer | (() => P<Uint8Array | ArrayBuffer>);

export interface FontEntry {
  src: FontSrc;
  weight: number;
  italic: boolean;
  parse: (b: Uint8Array) => Face;
  face?: Face;
  loading?: Promise<Face>;
}

export const breaks: { hyphenate?: (word: string) => string[] } = {};

/** Extra families for a text, tried after its own font. */
export const extra: { families?: (text: string, family: string) => string[] | undefined } = {};

/** family (lower case) -> registered faces */
export const fonts = new Map<string, FontEntry[]>();

/** Closest registered face, CSS-style: matching style first, then nearest weight. */
export const pick = (family: string, w: number, italic: boolean): FontEntry | undefined => {
  const list = fonts.get(family.toLowerCase());
  if (!list) return undefined;
  let best: FontEntry | undefined;
  let score = Infinity;
  for (const e of list) {
    const s = (e.italic === italic ? 0 : 10000) + Math.abs(e.weight - w) + (e.weight < w && w >= 400 ? 0.5 : 0);
    if (s < score) (score = s), (best = e);
  }
  return best;
};

const WEIGHTS: Record<string, number> = {
  thin: 100, hairline: 100, ultralight: 200, extralight: 200, light: 300, normal: 400, regular: 400,
  medium: 500, semibold: 600, demibold: 600, bold: 700, ultrabold: 800, extrabold: 800, heavy: 900, black: 900,
};

export const weight = (w: unknown): number =>
  typeof w === 'number' ? w : (typeof w === 'string' && (WEIGHTS[w.toLowerCase()] || parseInt(w))) || 400;
