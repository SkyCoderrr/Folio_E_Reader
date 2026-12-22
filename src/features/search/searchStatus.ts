import type { SearchState } from './searchController';

export const count = (n: number) => n.toLocaleString('en');

/** "12 of 1,000+ matches". */
export function statusText(s: SearchState): string {
  if (s.status === 'idle') return '';
  if (s.status === 'short') return 'Type at least two letters';
  if (!s.count) return s.status === 'searching' ? 'Searching…' : 'No matches';
  const total = `${count(s.count)}${s.limited ? '+' : ''}`;
  if (s.activeIndex >= 0) return `${count(s.activeIndex + 1)} of ${total}`;
  return `${total} ${s.count === 1 && !s.limited ? 'match' : 'matches'}`;
}
