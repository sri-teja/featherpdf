// Letter spacing for canvases that have none of their own: Safari and Mac apps
// built on an older WebKit ignore CanvasRenderingContext2D.letterSpacing.

type G = Pick<CanvasRenderingContext2D, 'measureText'> & { letterSpacing?: string };

let works: boolean | undefined;
/** Whether this browser's canvas really applies letterSpacing. */
export const hasSpacing = (g: G): boolean => {
  if (works === undefined) {
    const was = g.letterSpacing;
    const plain = g.measureText('ab').width;
    g.letterSpacing = '9px';
    works = g.measureText('ab').width > plain + 1;
    g.letterSpacing = was;
  }
  return works;
};

// letters that join or stack into shapes must be drawn together
const JOINED = /[\u0590-\u109f\u1780-\u17ff\u200d\ufb1d-\ufdff\ufe70-\ufeff]/;

/** The parts of `t` to draw one by one, each with its x, so letters end up `ls` further apart. Kerning is kept. */
export const spread = (g: G, t: string, ls: number): [string, number][] => {
  if (JOINED.test(t)) return [[t, 0]];
  const out: [string, number][] = [];
  let before = '';
  for (const [c] of t.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    out.push([c, g.measureText(before + c).width - g.measureText(c).width + out.length * ls]);
    before += c;
  }
  return out;
};
