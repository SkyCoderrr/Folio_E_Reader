import { bookPercent } from '../toc/bookPercent';
import type { SearchState } from './searchController';

export const count = (n: number) => n.toLocaleString('en');

/** What the earlier mentions come before: the page shown, or another place, which is named. */
const placeName = ({ here, before }: NonNullable<SearchState['earlier']>): string =>
  here ? 'this page' : before === null ? 'that place' : bookPercent(before);

/** The choice next to "Whole book". It says "this page" only while that is true. */
export const earlierLabel = (s: SearchState): string =>
  s.earlier && !s.earlier.here && s.earlier.before === null
    ? 'Earlier text'
    : `Before ${s.earlier ? placeName(s.earlier) : 'this page'}`;

/**
 * "12 of 4,331", "4,331 matches"; "12 mentions before 14%". Both are numbered as they stand in the
 * book: of the earlier mentions the first appearance is number 1, the latest has the highest.
 */
export function statusText(s: SearchState): string {
  if (s.status === 'idle') return '';
  if (s.status === 'short') return 'Two letters, or one in Chinese';
  if (!s.count) {
    if (s.status === 'searching') return 'Searching…';
    return s.earlier ? 'No earlier mention' : 'No matches';
  }
  const at = s.earlier?.before ?? null;
  const before = at === null ? '' : ` before ${bookPercent(at)}`;
  const number = s.earlier ? s.count - s.activeIndex : s.activeIndex + 1;
  if (s.activeIndex >= 0) return `${count(number)} of ${count(s.count)}${before}`;
  if (s.earlier)
    return `${count(s.count)} ${before ? '' : 'earlier '}${s.count === 1 ? 'mention' : 'mentions'}${before}`;
  return `${count(s.count)} ${s.count === 1 ? 'match' : 'matches'}`;
}

/** What the search looks through, before anything is typed. */
export const idleHint = ({ earlier }: SearchState): string =>
  earlier
    ? `Only what comes before ${placeName(earlier)} is searched.`
    : 'Capital letters and accents make no difference.';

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
    return {
      title: 'There is no earlier text to search',
      hint: earlier.here ? 'The book starts here.' : `The book starts at ${placeName(earlier)}.`,
    };
  return {
    title: `No earlier mention of ${words}`,
    hint: failed
      ? 'Part of the earlier text could not be read.'
      : earlier.selected
        ? 'It first appears in the text you selected.'
        : `It does not appear before ${placeName(earlier)}.`,
  };
}
