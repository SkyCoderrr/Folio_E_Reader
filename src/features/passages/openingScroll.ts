/**
 * How far to scroll so that a line at `top` of the text can be read, about in the middle, with no
 * line cut at the upper edge. `height` is that of its letters, in the middle of the line.
 */
export function openingScroll(at: { top: number; height: number; view: number; line: number }) {
  const start = at.top + at.height / 2 - at.line / 2;
  if (!(at.line > 0) || start + at.line <= at.view) return 0;
  return Math.round(start - Math.floor(at.view / 2 / at.line) * at.line);
}
