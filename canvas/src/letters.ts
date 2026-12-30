import type { Clip } from './clip';

/** What makes one emoji of several characters says nothing by itself, but asks for another font. */
const OTHER = /[\u0250-\u200f\u2010-\u{10ffff}]/gu;

/** Every character of a clip that a kit's fonts may lack, each once. */
export function otherLetters(clip: Clip): string {
  const { code, rows, parts, captions, narration, title, claim, scenes } = clip;
  const all = JSON.stringify([code, rows, parts, captions, narration, title, claim, scenes]);
  return [...new Set(all.match(OTHER))].sort().join('');
}
