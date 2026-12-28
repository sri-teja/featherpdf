// Font.register, kept apart from the core so the TrueType code is only
// bundled by apps that register a custom font.

import { breaks, extra, fonts, weight, type FontSrc } from './registry.ts';
import { parseTTF } from './ttf.ts';

export interface FontSource {
  src: FontSrc;
  fontWeight?: number | string;
  fontStyle?: 'normal' | 'italic' | 'oblique';
}

export interface FontRegistration extends Partial<FontSource> {
  family: string;
  fonts?: FontSource[];
}

export const Font = {
  register(r: FontRegistration): void {
    const list = r.fonts || [r as FontSource];
    const key = r.family.toLowerCase();
    const have = fonts.get(key) || [];
    for (const f of list) {
      have.push({ src: f.src, weight: weight(f.fontWeight), italic: f.fontStyle === 'italic' || f.fontStyle === 'oblique', parse: parseTTF });
    }
    fonts.set(key, have);
  },
  /** Return consecutive parts of a word, or pass undefined to disable hyphenation. */
  registerHyphenationCallback(cb?: (word: string) => string[]): void {
    breaks.hyphenate = cb;
  },
  /**
   * Return the families to try after a text's own font, for the characters it
   * lacks. Called for text beyond Latin; a family loads only when returned.
   */
  registerFallback(cb?: (text: string, family: string) => string[] | undefined): void {
    extra.families = cb;
  },
  registerEmojiSource(): void {},
  clear(): void {
    fonts.clear();
    breaks.hyphenate = undefined;
    extra.families = undefined;
  },
};
