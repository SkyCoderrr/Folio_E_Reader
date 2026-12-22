/** "37", "37%", "37.5 %" or "37,5" as a fraction of the book; null when it is not a place in it. */
export function parsePercent(text: string): number | null {
  const m = /^\s*(\d{1,3}(?:[.,]\d+)?)\s*[%％]?\s*$/.exec(text);
  const value = m ? Number(m[1]!.replace(',', '.')) : NaN;
  return value >= 0 && value <= 100 ? value / 100 : null;
}
