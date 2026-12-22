import { bookPercent } from '../toc/bookPercent';
import type { SearchState } from './searchController';

export const count = (n: number) => n.toLocaleString('en');

/** "12 of 4,331", "4,331 matches"; "12 mentions before 14%". */
export function statusText(s: SearchState): string {
  if (s.status === 'idle') return '';
  if (s.status === 'short') return 'Type at least two letters';
  if (!s.count) {
    if (s.status === 'searching') return 'Searching…';
    return s.earlier ? 'No earlier mention' : 'No matches';
  }
  const at = s.earlier?.before ?? null;
  const before = at === null ? '' : ` before ${bookPercent(at)}`;
  if (s.activeIndex >= 0) return `${count(s.activeIndex + 1)} of ${count(s.count)}${before}`;
  if (s.earlier)
    return `${count(s.count)} ${before ? '' : 'earlier '}${s.count === 1 ? 'mention' : 'mentions'}${before}`;
  return `${count(s.count)} ${s.count === 1 ? 'match' : 'matches'}`;
}

/** What to say when a search has found nothing. */
export function emptyText(s: SearchState): { title: string; hint: string } {
  const words = `“${s.query.trim()}”`;
  const { earlier, failed } = s;
  if (!earlier)
    return {
      title: `No matches for ${words}`,
      hint: failed
        ? 'Part of this book could not be read.'
        : 'Check the spelling or try fewer words.',
    };
  if (earlier.nothing)
    return { title: 'There is no earlier text to search', hint: 'The book starts here.' };
  return {
    title: `No earlier mention of ${words}`,
    hint: failed
      ? 'Part of the earlier text could not be read.'
      : earlier.selected
        ? 'It appears here for the first time.'
        : 'It does not appear before this page.',
  };
}
