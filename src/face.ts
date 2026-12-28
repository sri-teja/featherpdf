// Fonts. The 12 standard PDF fonts cost zero bytes in the file (viewers ship
// them), so they are the default. Custom TrueType fonts live in ttf.ts and are
// only bundled when Font.register is imported.

import type { Writer } from './pdf.ts';
import { STD } from './std-data.ts';

export interface Face {
  /** ascender, descender (negative) and default line height, per 1pt of font size */
  asc: number;
  desc: number;
  lh: number;
  /** advance width in 1/1000 em */
  width(cp: number): number;
  /** whether the font has a glyph for this character (for fallback lists) */
  has(cp: number): boolean;
  /** advance width of a string in 1/1000 em, shaped when the script needs it */
  measure?(s: string): number | undefined;
  /** word width cache (1/1000 em), shared across documents */
  wc?: Map<string, number>;
  /** content-stream operators that draw `s` at the current point; records the glyphs used */
  show(s: string, size: number): string;
  /** writes the font objects, returns the font dictionary id */
  emit(w: Writer, tag: string): number;
  /** a per-document copy (custom fonts track their own glyph subset) */
  fork(): Face;
}

// Unicode to WinAnsi for the 0x80-0x9F block; 0xA0-0xFF match Latin-1.
const WA: Record<number, number> = {
  0x20ac: 128, 0x201a: 130, 0x192: 131, 0x201e: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135,
  0x2c6: 136, 0x2030: 137, 0x160: 138, 0x2039: 139, 0x152: 140, 0x17d: 142, 0x2018: 145,
  0x2019: 146, 0x201c: 147, 0x201d: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x2dc: 152,
  0x2122: 153, 0x161: 154, 0x203a: 155, 0x153: 156, 0x17e: 158, 0x178: 159,
};

const UNASSIGNED = new Set([129, 141, 143, 144, 157]);

// U+0080-U+009F are control characters, found in text that was Windows-1252 but
// was decoded as Latin-1. They mean the character Windows has there: 0x85 is an
// ellipsis. Five of them are unassigned.
const winAnsi = (cp: number): number =>
  cp < 128 ? (cp < 32 ? 32 : cp) : cp < 256 && !(cp < 160 && UNASSIGNED.has(cp)) ? cp : WA[cp] || 63;

class Std implements Face {
  asc: number;
  desc: number;
  lh: number;
  w: Uint16Array;
  name: string;

  constructor(name: string, metrics: string) {
    this.name = name;
    const d = STD[metrics];
    this.w = new Uint16Array(256);
    if (d) {
      for (let i = 0; i < 224; i++) this.w[32 + i] = parseInt(d[0].substr(i * 2, 2), 36);
      this.asc = d[1] / 1000;
      this.desc = d[2] / 1000;
      this.lh = (d[4] - d[3]) / 1000;
    } else {
      // Courier: every glyph is 600 wide
      this.w.fill(600);
      this.asc = 0.629;
      this.desc = -0.157;
      this.lh = 1.055;
    }
  }

  wc = new Map<string, number>();

  width(cp: number): number {
    return this.w[winAnsi(cp)];
  }

  has(cp: number): boolean {
    return cp === 63 || winAnsi(cp) !== 63;
  }

  show(s: string): string {
    let r = '(';
    for (let i = 0; i < s.length; i++) {
      const c = winAnsi(s.charCodeAt(i));
      r += c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : String.fromCharCode(c);
    }
    return r + ')Tj';
  }

  emit(w: Writer): number {
    return w.put(`<</Type/Font/Subtype/Type1/BaseFont/${this.name}/Encoding/WinAnsiEncoding>>`);
  }

  fork(): Face {
    return this;
  }
}

const cache: Record<string, Face> = {};

/** Standard font for a family and style, or undefined if the family is not standard. */
export const stdFace = (family: string, bold: boolean, italic: boolean): Face | undefined => {
  let f = family.toLowerCase().replace(/[\s_]/g, '');
  // accept full names like "Helvetica-Bold" or "Times-BoldItalic"
  if (f.includes('-')) {
    const [base, v] = f.split('-');
    bold ||= v.includes('bold');
    italic ||= v.includes('italic') || v.includes('oblique');
    f = base;
  }
  const base = f === 'helvetica' || f === 'arial' || f === 'sans-serif' ? 'Helvetica'
    : f === 'times' || f === 'timesroman' || f === 'timesnewroman' || f === 'serif' ? 'Times'
    : f === 'courier' || f === 'monospace' ? 'Courier' : '';
  if (!base) return undefined;
  const serif = base === 'Times';
  const style = bold && italic ? (serif ? 'BoldItalic' : 'BoldOblique') : bold ? 'Bold' : italic ? (serif ? 'Italic' : 'Oblique') : serif ? 'Roman' : '';
  const name = base + (style ? '-' + style : '');
  // Helvetica's oblique styles share widths with the upright ones
  const metrics = base === 'Courier' ? '' : base === 'Helvetica' ? (bold ? 'Helvetica-Bold' : 'Helvetica') : name;
  return (cache[name] ||= new Std(name, metrics));
};
