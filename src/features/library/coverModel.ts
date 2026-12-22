/** Generated covers (books without a cover image): colour and type size from the book alone. */

const PALETTE = 10; // --cover-1 … --cover-10 in tokens.css

/** Stable palette entry from a book id (FNV-1a). */
export function coverColor(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `var(--cover-${((h >>> 0) % PALETTE) + 1})`;
}

const WIDE = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
/** Rough advance in em of the display face; caps and CJK are wider. */
const advance = (ch: string) => (WIDE.test(ch) ? 1 : /[A-ZMW@%]/.test(ch) ? 0.74 : /[iljt.,'’ ]/.test(ch) ? 0.34 : 0.58);
const width = (s: string) => [...s].reduce((sum, ch) => sum + advance(ch), 0);

/** File-name titles have no spaces: let them wrap after the separators. */
export const breakable = (title: string) => title.replace(/([_\-./\\])(?=\S)/g, '$1\u200b');

/**
 * Title size in percent of the cover width: as large as the text allows, and never so large that
 * the longest word is wider than the line (words must not break). CJK text wraps anywhere.
 */
export function coverTitleSize(title: string): number {
  const LINE = 78; // cqi: the cover less its margins
  const words = breakable(title).split(/[\s\u200b]+/);
  const longest = Math.max(1, ...words.map((w) => (WIDE.test(w) ? 1 : width(w))));
  const total = width(title);
  const byLength = total <= 4 ? 21 : total <= 8 ? 17 : total <= 16 ? 14 : total <= 30 ? 12 : 10;
  return Math.max(5, Math.min(byLength, Math.floor((LINE / longest) * 10) / 10));
}
