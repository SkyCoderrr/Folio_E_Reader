import { foldQuery } from '../../engine/search/fold';

/**
 * "37", "37%", "37.5 %", "37,5" or the same in full-width characters ("３７．５％") as a fraction of
 * the book; null when it is not a place in it.
 */
export function parsePercent(text: string): number | null {
  // Folding turns full-width characters into plain ones; 。 is the full stop of a Chinese keyboard.
  const m = /^(\d{1,3})(?:[.,。](\d*))?\s*%?$/.exec(foldQuery(text));
  const value = m ? Number(`${m[1]}.${m[2] || 0}`) : NaN;
  return value >= 0 && value <= 100 ? value / 100 : null;
}
