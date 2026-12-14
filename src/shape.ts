// Text shaping for scripts whose letters join, reorder or stack (Indic,
// Arabic, Hebrew, Thai, Khmer, Myanmar...). It uses HarfBuzz, the engine in
// Chrome and Android, but only when a document has such text: the ~175 KB
// WebAssembly module is never loaded for Latin, Greek, Cyrillic or CJK.

export interface Glyph {
  /** glyph id */
  g: number;
  /** cluster: UTF-16 index of the first character this glyph came from */
  c: number;
  /** advance and offsets, in font units */
  ax: number;
  dx: number;
  dy: number;
}

/** Characters that need shaping. */
export const COMPLEX = /[֐-ࣿऀ-෿฀-࿿က-႟ក-៿ᨀ-᫿꣠-ꣿיִ-﷿ﹰ-﻿]/;
/** Right-to-left letters (Hebrew, Arabic, Syriac, Thaana, NKo and presentation forms). */
export const RTL = /[֐-ࣿיִ-﷿ﹰ-﻿]/;

type HB = any;
let hb: HB | null = null;
let loading: Promise<HB> | null = null;
let loader: (() => Promise<HB>) | null = null;

/** Where to get HarfBuzz from (the platform entry sets a default). */
export const setShaperLoader = (f: () => Promise<HB>) => (loader = f);

export const shaperReady = () => !!hb;

/** Load HarfBuzz once; resolves to false when it isn't available. */
export const loadShaper = (): Promise<boolean> | boolean => {
  if (hb) return true;
  if (!loader) return false;
  loading ||= loader().then((m) => (hb = m && (m.default?.Buffer ? m.default : m)), () => null);
  return loading.then((m) => !!m);
};

const fonts = new WeakMap<Uint8Array, any>();

/** Shape one run of text with the font file `b`. */
export const shape = (b: Uint8Array, text: string): Glyph[] => {
  let font = fonts.get(b);
  if (!font) {
    const copy = b.slice();
    font = new hb.Font(new hb.Face(new hb.Blob(copy.buffer)));
    fonts.set(b, font);
  }
  const buf = new hb.Buffer();
  try {
    buf.addText(text);
    buf.guessSegmentProperties();
    hb.shape(font, buf);
    const info = buf.getGlyphInfos();
    const pos = buf.getGlyphPositions();
    const out: Glyph[] = new Array(info.length);
    for (let i = 0; i < info.length; i++) out[i] = { g: info[i].codepoint, c: info[i].cluster, ax: pos[i].xAdvance, dx: pos[i].xOffset, dy: pos[i].yOffset };
    return out;
  } finally {
    buf.destroy?.();
  }
};
