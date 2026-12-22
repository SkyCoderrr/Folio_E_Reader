/** Text beside the page (a note, a kept passage) is a little smaller than the page's own. */
export const noteFontSize = (fontSizePx?: number): number | undefined =>
  fontSizePx && Math.min(22, Math.max(14, Math.round(fontSizePx * 0.88)));
