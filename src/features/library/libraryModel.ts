import type { BookRecord, LibrarySort } from '@contract/types';
import { daysAgo } from '../stats/format';

export type SortDir = 'asc' | 'desc';
export type ProgressFilter = 'all' | 'reading' | 'unread' | 'finished';
export type FormatFilter = 'all' | 'epub' | 'txt';
/** Every order the library offers. Format and Time left have no contract value: they last a session. */
export type SortKey = LibrarySort | 'format' | 'timeLeft';
export interface ColumnSort {
  key: 'format' | 'timeLeft';
  dir: SortDir;
}

export const PROGRESS_FILTERS: { value: ProgressFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'reading', label: 'Reading' },
  { value: 'unread', label: 'Unread' },
  { value: 'finished', label: 'Finished' },
];
export const FORMAT_FILTERS: { value: Exclude<FormatFilter, 'all'>; label: string }[] = [
  { value: 'epub', label: 'EPUB' },
  { value: 'txt', label: 'TXT' },
];

/** `order`: what the two directions mean, ascending first. */
export const SORTS: { key: SortKey; label: string; order: [asc: string, desc: string] }[] = [
  { key: 'lastRead', label: 'Last read', order: ['Oldest first', 'Newest first'] },
  { key: 'added', label: 'Date added', order: ['Oldest first', 'Newest first'] },
  { key: 'title', label: 'Title', order: ['A to Z', 'Z to A'] },
  { key: 'author', label: 'Author', order: ['A to Z', 'Z to A'] },
  { key: 'progress', label: 'Progress', order: ['Least first', 'Most first'] },
  { key: 'timeLeft', label: 'Time left', order: ['Shortest first', 'Longest first'] },
  { key: 'format', label: 'Format', order: ['A to Z', 'Z to A'] },
];
export const sortInfo = (key: SortKey) => SORTS.find((s) => s.key === key)!;
export const isContractSort = (key: SortKey): key is LibrarySort =>
  key !== 'format' && key !== 'timeLeft';

const collator = new Intl.Collator(['zh-Hans-u-co-pinyin', 'en'], {
  numeric: true,
  sensitivity: 'base',
});

/** Natural direction when a sort is first chosen. */
export function defaultSortDir(sort: SortKey): SortDir {
  return sort === 'lastRead' || sort === 'added' || sort === 'progress' ? 'desc' : 'asc';
}

/** The backend owns the rule: a book can be at 100% and marked as not finished, or the reverse. */
export function isFinished(b: BookRecord): boolean {
  return b.finishedAt !== null;
}

/** Opened and not finished, or finished and being read again (the backend's rule as well). */
export function isReading(b: BookRecord): boolean {
  return isFinished(b) ? b.readingAgain : !isNew(b);
}

/** Never opened (contract, library_list): shows "New". */
export function isNew(b: BookRecord): boolean {
  return b.lastOpenedAt === null && !isFinished(b);
}

export function sortBooks(books: BookRecord[], sort: LibrarySort, dir: SortDir): BookRecord[] {
  const sign = dir === 'asc' ? 1 : -1;
  const byText = (a: string | null, b: string | null): number => {
    // Missing authors always sort last.
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;
    return sign * collator.compare(a, b);
  };
  const cmp = (a: BookRecord, b: BookRecord): number => {
    switch (sort) {
      case 'title':
        return byText(a.title, b.title);
      case 'author':
        return byText(a.author, b.author);
      case 'progress':
        return sign * (a.progress - b.progress);
      case 'added':
        return sign * (a.addedAt - b.addedAt);
      case 'lastRead': {
        // Never-opened books sort after opened ones in either direction.
        if (a.lastOpenedAt === null && b.lastOpenedAt === null)
          return sign * (a.addedAt - b.addedAt);
        if (a.lastOpenedAt === null) return 1;
        if (b.lastOpenedAt === null) return -1;
        return sign * (a.lastOpenedAt - b.lastOpenedAt);
      }
    }
  };
  return [...books].sort(
    (a, b) => cmp(a, b) || collator.compare(a.title, b.title) || (a.id < b.id ? -1 : 1),
  );
}

/** The orders without a contract value; books without data go last. */
export function sortByColumn(
  books: BookRecord[],
  { key, dir }: ColumnSort,
  timeLeftMs: Record<string, number> = {},
): BookRecord[] {
  const sign = dir === 'asc' ? 1 : -1;
  const out = [...books];
  if (key === 'format') return out.sort((a, b) => sign * a.format.localeCompare(b.format));
  return out.sort((a, b) => {
    const x = timeLeftMs[a.id],
      y = timeLeftMs[b.id];
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
    return sign * (x - y);
  });
}

/** One form for text that looks the same: full-width letters, accents and case are ignored. */
const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase();
const haystacks = new WeakMap<BookRecord, string>();
function haystack(b: BookRecord): string {
  let text = haystacks.get(b);
  if (text === undefined) {
    text = fold([b.title, b.author ?? '', b.fileName.replace(/\.\w+$/, '')].join('\n'));
    haystacks.set(b, text);
  }
  return text;
}

/** Every word of the query must appear in the title, the author or the file name. */
export function searchBooks(books: BookRecord[], query: string): BookRecord[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return books;
  return books.filter((b) => words.every((w) => haystack(b).includes(w)));
}

/** Unread, reading and finished as the contract defines them (library_list): a book read again is both of the last two. */
export function filterBooks(
  books: BookRecord[],
  filter: ProgressFilter,
  format: FormatFilter,
): BookRecord[] {
  if (filter === 'all' && format === 'all') return books;
  return books.filter((b) => {
    if (format !== 'all' && b.format !== format) return false;
    switch (filter) {
      case 'all':
        return true;
      case 'finished':
        return isFinished(b);
      case 'unread':
        return isNew(b);
      case 'reading':
        return isReading(b);
    }
  });
}

/** The books being read that can be opened, the most recent first. */
export function continueReading(books: BookRecord[], max: number): BookRecord[] {
  return books
    .filter((b) => b.lastOpenedAt !== null && isReading(b) && !b.fileMissing)
    .sort((a, b) => b.lastOpenedAt! - a.lastOpenedAt!)
    .slice(0, max);
}

const MIN = 60_000;
const HOUR = 60 * MIN;

export const formatDate = (ts: number) =>
  new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/** Hours today, calendar days (as the statistics count them) up to 7 days ago, then a short date. */
export function formatLastRead(ts: number | null, now: number = Date.now()): string {
  if (ts === null) return 'Never';
  const days = daysAgo(new Date(ts), new Date(now));
  if (days <= 0) {
    const d = Math.max(0, now - ts);
    if (d < MIN) return 'Just now';
    if (d < HOUR) return `${Math.floor(d / MIN)} min ago`;
    return `${Math.floor(d / HOUR)} h ago`;
  }
  if (days === 1) return 'Yesterday';
  if (days <= 7) return `${days} days ago`;
  return formatDate(ts);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`;
}

/** "zh-Hans" -> "Simplified Chinese"; the tag itself when the system has no name for it. */
export function languageName(tag: string | null): string | null {
  if (!tag) return null;
  try {
    return new Intl.DisplayNames(undefined, { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

export function progressPercent(b: BookRecord): number {
  return Math.min(100, Math.max(0, Math.round(b.progress * 100)));
}

/** What the progress cell says, for the accessible name. */
export function statusText(b: BookRecord): string {
  if (b.fileMissing) return 'file missing';
  if (isFinished(b)) return b.readingAgain ? `finished, ${progressPercent(b)}% read again` : 'finished';
  return isNew(b) ? 'new' : `${progressPercent(b)}% read`;
}

/** “Title”, or a plain count for several. */
export const bookNoun = (books: readonly BookRecord[]) =>
  books.length === 1 ? `“${books[0]!.title}”` : `${books.length.toLocaleString()} books`;

/** DOM id of a book in the list (aria-activedescendant). */
export const optionId = (id: string) => `book-${id}`;
