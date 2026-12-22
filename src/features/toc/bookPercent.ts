/**
 * A place in the book as shown everywhere in the reader: whole percent, rounded, so going to 37%
 * reads 37% there. 100% is kept for the very end (Locator.progress is exactly 1 only there).
 */
export function wholePercent(progress: number): number {
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  return p >= 0.99995 ? 100 : Math.min(99, Math.round(p * 100));
}
export const bookPercent = (progress: number): string => `${wholePercent(progress)}%`;
