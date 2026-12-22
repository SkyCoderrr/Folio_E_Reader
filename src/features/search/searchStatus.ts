import type { SearchState } from './searchController';

export const count = (n: number) => n.toLocaleString('en');

/** "12 of 4,331", "4,331 matches". */
export function statusText(s: SearchState): string {
  if (s.status === 'idle') return '';
  if (s.status === 'short') return 'Two letters or one Chinese character';
  if (!s.count) return s.status === 'searching' ? 'Searching…' : 'No matches';
  if (s.activeIndex >= 0) return `${count(s.activeIndex + 1)} of ${count(s.count)}`;
  return `${count(s.count)} ${s.count === 1 ? 'match' : 'matches'}`;
}
