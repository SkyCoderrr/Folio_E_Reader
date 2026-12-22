/**
 * What the "Go to" field offers for what is typed in it. Pure: nothing here moves the book.
 *
 *   37, 37.5%      a place in the book, shown between the chapters around it
 *   #12            a contents entry by its number, the one the reader's readout counts with
 *   @, @garden     bookmarks
 *   anything else  chapter titles
 */
import type { TocSpan } from '../../toc/tocModel';
import type { BookmarkRowData } from '../../toc/TocSidebar';
import { bookPercent } from '../../toc/bookPercent';
import { charWidth, foldQuery, foldText } from '../../../engine/search/fold';
import { parsePercent } from '../parsePercent';
import { askedNumber } from './chapterNumber';
import type { ContentsIndex, Span } from './contentsIndex';

export type Destination =
  /** `here`: the page the reader is on, before anything was typed. */
  | { kind: 'place'; progress: number; here: boolean }
  | { kind: 'entry'; entry: number; marks: readonly Span[] }
  | { kind: 'bookmark'; row: BookmarkRowData; marks: readonly Span[]; labelMarks: readonly Span[] }
  /** No title answers: the text of the book might. */
  | { kind: 'search'; text: string };

export interface GoToBook {
  index: ContentsIndex;
  /** One for each entry of the index, in the same order. */
  spans: readonly TocSpan[];
  /** Key of the entry the reader is in; null before the first one, undefined while it is not known. */
  current: string | null | undefined;
  bookmarks: readonly BookmarkRowData[];
  /** Key of the entry at a fraction of the book; undefined while that is not known yet. */
  entryAt: (progress: number) => string | null | undefined;
}

export interface Answer {
  rows: readonly Destination[];
  /** The row Enter goes to; -1 for none. */
  active: number;
  /** The rows are the contents, read around the active one; else they are matches, best first. */
  around: boolean;
  /** What to say about it: how many there are, or why there is nothing. */
  note: string;
  /** What was typed names no place. */
  invalid: boolean;
}

const NO_MARKS: readonly Span[] = [];
const count = (n: number) => n.toLocaleString('en');
const NOTHING: Answer = { rows: [], active: -1, around: false, note: '', invalid: false };
export const NO_BOOKMARKS = 'No bookmarks yet';
const OUTSIDE = 'Enter a number from 0 to 100.';

export const placed = (span: TocSpan | undefined): boolean => span !== undefined && span.start !== null;

/** Number of each entry among those that lead somewhere, as tocOrdinal counts; 0 for the others. */
export function entryNumbers(spans: readonly TocSpan[]): number[] {
  let n = 0;
  return spans.map((s) => (placed(s) ? ++n : 0));
}

/** The contents as rows, from which the reader looks around. */
const contentsRows = (book: GoToBook): Destination[] =>
  book.index.entries.map((_, entry) => ({ kind: 'entry', entry, marks: NO_MARKS }));

function placeAnswer(book: GoToBook, progress: number, here: boolean): Answer {
  const place: Destination = { kind: 'place', progress, here };
  const key = here ? book.current : book.entryAt(progress);
  const alone = { ...NOTHING, rows: [place], active: 0 };
  if (key === undefined || !book.index.entries.length) return alone;
  const rows = contentsRows(book);
  const at = key === null ? 0 : book.index.entries.findIndex((e) => e.key === key) + 1;
  rows.splice(at, 0, place);
  return { ...alone, rows, active: at, around: true };
}

function numberAnswer(book: GoToBook, digits: string): Answer {
  const total = entryNumbers(book.spans).reduce((max, n) => Math.max(max, n), 0);
  if (!total) return { ...NOTHING, note: 'This book has no contents.', invalid: digits !== '' };
  const rows = contentsRows(book);
  if (!digits) {
    const active = book.index.entries.findIndex((e) => e.key === book.current);
    return { rows, active: Math.max(0, active), around: true, note: '', invalid: false };
  }
  const active = Number(digits) ? entryNumbers(book.spans).indexOf(Number(digits)) : -1;
  if (active >= 0) return { rows, active, around: true, note: '', invalid: false };
  const entries = total === 1 ? '1 contents entry' : `${count(total)} contents entries`;
  return { ...NOTHING, note: `This book has ${entries}.`, invalid: true };
}

/** Where the folded words of `needle` are in `text`. */
function marksIn(text: string, needle: string): Span[] {
  const f = foldText(text);
  const out: Span[] = [];
  for (let i = f.text.indexOf(needle); i >= 0; i = f.text.indexOf(needle, i + needle.length))
    out.push([f.starts[i]!, f.ends[i + needle.length - 1]!]);
  return out;
}

function bookmarkAnswer(book: GoToBook, text: string): Answer {
  if (!book.bookmarks.length) return { ...NOTHING, note: NO_BOOKMARKS };
  const needle = foldQuery(text);
  const rows: Destination[] = [];
  for (const row of book.bookmarks) {
    const marks = needle ? marksIn(row.excerpt, needle) : NO_MARKS;
    const labelMarks = needle ? marksIn(row.label, needle) : NO_MARKS;
    if (!needle || marks.length || labelMarks.length) rows.push({ kind: 'bookmark', row, marks, labelMarks });
  }
  if (!rows.length) return { ...NOTHING, note: `No bookmark contains “${text.trim()}”.` };
  const note = `${count(rows.length)} ${rows.length === 1 ? 'bookmark' : 'bookmarks'}`;
  return { rows, active: 0, around: false, note, invalid: false };
}

function titleAnswer(book: GoToBook, text: string): Answer {
  const hits = book.index.find(text);
  if (hits.length) {
    const rows = hits.map(({ entry, marks }): Destination => ({ kind: 'entry', entry, marks }));
    const note = `${count(hits.length)} ${hits.length === 1 ? 'chapter' : 'chapters'}`;
    return { rows, active: 0, around: false, note, invalid: false };
  }
  // "Chapter 12" where no heading prints a number: the twelfth entry is the closest there is.
  const asked = askedNumber(foldQuery(text));
  const byNumber = asked && !asked.rest ? entryNumbers(book.spans).indexOf(asked.value) : -1;
  const search: Destination = { kind: 'search', text: text.trim() };
  if (asked?.value && asked.unit && byNumber >= 0)
    return {
      rows: [{ kind: 'entry', entry: byNumber, marks: NO_MARKS }, search],
      active: 0,
      around: false,
      note: 'No heading has that number.',
      invalid: false,
    };
  const note = !book.index.entries.length
    ? 'This book has no contents.'
    : /^\d+$/.test(foldQuery(text))
      ? `No chapter contains “${text.trim()}”. A percentage ends at 100.`
      : `No chapter contains “${text.trim()}”.`;
  return { ...NOTHING, rows: [search], active: 0, note };
}

/** `untouched`: the field still holds what it opened with, the place the reader is at (`progress`). */
export function answer(book: GoToBook, text: string, progress: number, untouched: boolean): Answer {
  if (untouched) return placeAnswer(book, progress, true);
  const typed = foldQuery(text);
  if (!typed) return placeAnswer(book, progress, true);
  if (typed.startsWith('@')) return bookmarkAnswer(book, text.trim().slice(1));
  if (typed.startsWith('#')) {
    const rest = typed.slice(1).trim();
    if (/^\d*$/.test(rest)) return numberAnswer(book, rest);
    return titleAnswer(book, text.trim().slice(1)); // #序章
  }
  const target = parsePercent(text);
  if (target !== null) return placeAnswer(book, target, false);
  if (/^-?\d+(?:[.,]\d*)?\s*%$/.test(typed)) return { ...NOTHING, note: OUTSIDE, invalid: true };
  return titleAnswer(book, text);
}

/** "37%", or "37.5%" when that is what was asked for. */
export const exactPercent = (progress: number): string =>
  Number.isInteger(Number((progress * 100).toFixed(2))) ? bookPercent(progress) : `${Number((progress * 100).toFixed(2))}%`;

/** Columns of a row that may go before the first mark: a match further in would be cut off. */
const LEAD_COLUMNS = 26;
const KEEP_COLUMNS = 10;

/** Where to begin showing `text` so that its first mark can be seen; 0 when it can be anyway. */
export function showFrom(text: string, marks: readonly Span[], lead = LEAD_COLUMNS): number {
  const first = marks[0]?.[0] ?? 0;
  const before = [...text.slice(0, first)];
  if (before.reduce((sum, c) => sum + charWidth(c), 0) <= lead) return 0;
  let from = first;
  for (let columns = 0; before.length && columns < KEEP_COLUMNS; ) {
    const c = before.pop()!;
    columns += charWidth(c);
    from -= c.length;
  }
  const space = text.indexOf(' ', from); // not in the middle of a word
  return space >= 0 && space < first ? space + 1 : from;
}
