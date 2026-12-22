import { describe, expect, it } from 'vitest';
import type { Bookmark, Locator } from '@contract/types';
import { bookProgress, sectionWeights } from '../../../engine/renderers/flow/flowMath';
import { buildTocSpans } from '../../toc/tocModel';
import { bookmarksInView } from './bookmarksInView';
import { EndOfBook } from './endOfBook';
import { chapterAt, chapterTicks, locatorAt, positionAt, progressOf } from './places';
import { screenChars } from './screens';
import { timeLeft } from './timeLeft';

// One file holds chapters I to III (as in Pride and Prejudice), the next one chapter IV.
const toc = [
  { label: 'I', href: 'a#1' },
  { label: 'II', href: 'a#2' },
  { label: 'III', href: 'a#3' },
  { label: 'IV', href: 'b' },
];
const weights = [1000, 6000, 3000];
const spans = buildTocSpans(toc, {
  resolve: (h) => (h.startsWith('a') ? 1 : 2),
  weights,
  chapterKey: String,
  offsets: new Map([
    ['a#1', 0],
    ['a#2', 2000],
    ['a#3', 4000],
  ]),
});
const map = { toc, spans, labels: [null, 'I', 'IV'] };
const at = (sectionIndex: number, charOffset: number, extra: Partial<Locator> = {}): Locator => ({
  sectionIndex,
  charOffset,
  cfi: null,
  globalCharOffset: null,
  snippet: 'x',
  progress: progressOf(weights, { sectionIndex, charOffset, progress: 0 } as Locator),
  ...extra,
});

describe('chapterAt', () => {
  it('names the entry that contains the place, not the first one of its file', () => {
    expect(chapterAt(map, at(1, 4100))).toBe('III');
    expect(chapterAt(map, at(2, 0))).toBe('IV');
  });
  it('front matter has no name; only a book without contents counts sections', () => {
    expect(chapterAt(map, at(0, 0))).toBeNull();
    expect(chapterAt({ toc: [], spans: [], labels: [null, null] }, at(1, 0))).toBe('Section 2');
    expect(chapterAt({ toc: [], spans: [], labels: [null] }, at(0, 0))).toBeNull();
  });
});

it('turns a book fraction into a place and back', () => {
  expect(positionAt(weights, 0.5)).toEqual({ sectionIndex: 1, charOffset: 4000, progress: 0.5 });
  expect(chapterAt(map, positionAt(weights, 0.5))).toBe('III');
  expect(locatorAt(weights, 1)).toMatchObject({ sectionIndex: 2, progress: 1 });
  expect(locatorAt(weights, 0.5)).toMatchObject({ sectionIndex: 1, charOffset: 0, snippet: '' });
  expect(progressOf(weights, at(1, 4000))).toBe(0.5);
  expect(progressOf(weights, at(2, 10, { progress: 1 }))).toBe(1);
});

it('marks chapter starts, the top level only when there are too many, none when still too many', () => {
  expect(chapterTicks(spans, 0.1)).toEqual([0.1, 0.3, 0.5, 0.7]);
  const many = (key: (i: number) => string) =>
    Array.from({ length: 40 }, (_, i) => ({ ...spans[0]!, key: key(i), from: i / 40 }));
  expect(chapterTicks(many((i) => (i % 10 ? `0.${i}` : `${i}`)), 0.05)).toEqual([0.25, 0.5, 0.75]);
  expect(chapterTicks(many(String), 0.05)).toEqual([]);
});
it('leaves out marks too close to an end of the bar or to each other (front matter of a few lines)', () => {
  const starts = [0, 0.003, 0.006, 0.05, 0.053, 0.5, 0.996];
  const rows = starts.map((from, i) => ({ ...spans[0]!, key: String(i), from }));
  expect(chapterTicks(rows, 0.01)).toEqual([0.05, 0.5]);
});

describe('timeLeft', () => {
  const left = (position: Locator, currentKey: string | null) =>
    timeLeft({
      charsPerMin: 100,
      position,
      sectionChars: weights,
      spans,
      reading: { currentKey, currentHref: null, currentChapterKey: null, percent: null },
    });
  it('counts to the end of the chapter shown, not of its file (stats-txt-3)', () => {
    // 2000 chars to chapter II, although the file goes on for 6000.
    expect(left(at(1, 0), '0')).toEqual({
      chapter: '20 min left in chapter',
      book: '1 h 30 min left in book',
    });
  });
  it('says less than a minute instead of 0, and nothing at the end or without a chapter', () => {
    expect(left(at(1, 1960), '0').chapter).toBe('Less than a minute left in chapter');
    expect(left(at(0, 0), null)).toEqual({ chapter: null, book: '1 h 40 min left in book' });
    expect(left(at(2, 0), '3')).toEqual({ chapter: null, book: '30 min left in book' }); // the last chapter
    expect(left(at(2, 2900, { progress: 1 }), '3')).toEqual({ chapter: null, book: null });
  });
});

describe('timeLeft in a book with pictures: they take no reading time', () => {
  // Plates before three chapters of 30,000 characters, and plates after them.
  const chars = [...Array<number>(10).fill(0), 30_000, 30_000, 30_000, ...Array<number>(40).fill(0)];
  const chapters = buildTocSpans(
    [10, 11, 12, 13].map((i) => ({ label: `${i}`, href: `${i}` })),
    { resolve: Number, weights: sectionWeights(chars), chapterKey: String },
  );
  const left = (sectionIndex: number, share: number, currentKey: string | null) =>
    timeLeft({
      charsPerMin: 500,
      position: { progress: bookProgress(sectionWeights(chars), sectionIndex, share) },
      sectionChars: chars,
      spans: chapters,
      reading: { currentKey, currentHref: null, currentChapterKey: null, percent: null },
    });
  it('neither before, within nor after the text', () => {
    expect(left(0, 0, null)).toEqual({ chapter: null, book: '3 h left in book' });
    expect(left(10, 0, '0')).toEqual({ chapter: '1 h left in chapter', book: '3 h left in book' });
    expect(left(12, 0.9, '2')).toEqual({ chapter: '6 min left in chapter', book: '6 min left in book' });
  });
  it('says nothing where only pictures are left', () => {
    expect(left(20, 0, '3')).toEqual({ chapter: null, book: null });
  });
});

it('a screen of Latin text holds about twice the characters of a CJK one, within the column', () => {
  const shape = {
    widthPx: 2560,
    heightPx: 800,
    pages: 1 as const,
    fontSizePx: 20,
    lineHeightPx: 40,
    marginXPx: 40,
    maxLineWidthPx: 800,
    cjk: true,
  };
  expect(screenChars(shape)).toBe(800); // 20 lines of 40, however wide the window
  expect(screenChars({ ...shape, cjk: false })).toBeGreaterThan(1700);
  expect(screenChars({ ...shape, pages: 2 })).toBe(1600);
});

it('a page is bookmarked when any bookmark is visible on it, or sits exactly here', () => {
  const row = (id: string, locator: Locator) => ({ id, locator }) as Bookmark;
  const rows = [row('a', at(1, 100)), row('b', at(1, 130)), row('c', at(1, 900))];
  const visible = (l: Locator) => l.charOffset >= 120 && l.charOffset < 500;
  expect(bookmarksInView(rows, at(1, 120), visible).map((r) => r.id)).toEqual(['b']);
  expect(bookmarksInView(rows, at(1, 900), () => false).map((r) => r.id)).toEqual(['c']);
});

it('two stacked pictures and the text below them are three places at one offset', () => {
  const row = (id: string, cfi: string | null) => ({ id, locator: at(1, 40, { cfi, globalCharOffset: 1040 }) }) as Bookmark;
  const rows = [row('first', 'epubcfi(/6/4!/4/2)'), row('second', 'epubcfi(/6/4!/4/4)'), row('text', 'epubcfi(/6/4!/4/6/1:0)')];
  const here = (cfi: string | null) =>
    bookmarksInView(rows, at(1, 40, { cfi, globalCharOffset: 1040 }), () => false).map((r) => r.id);
  expect(here('epubcfi(/6/4!/4/4)')).toEqual(['second']);
  expect(here('epubcfi(/6/4!/4/6/1:0)')).toEqual(['text']);
  expect(here('epubcfi(/6/4!/4/8)')).toEqual([]);
  expect(here(null)).toHaveLength(3); // no CFI to go by: the offset decides, as in a TXT
});

it('the end of a book that closes with pictures is not the picture before it', () => {
  const cfi = 'epubcfi(/6/4!/4/2)';
  const row = (id: string, extra: Partial<Locator>) => ({ id, locator: at(1, 0, { snippet: '', ...extra }) }) as Bookmark;
  const rows = [row('picture', { cfi, progress: 0.9 }), row('end', { progress: 1 })];
  const here = (extra: Partial<Locator>) => bookmarksInView(rows, at(1, 0, { snippet: '', ...extra }), () => false).map((r) => r.id);
  expect(here({ progress: 1 })).toEqual(['end']);
  expect(here({ cfi, progress: 0.9 })).toEqual(['picture']);
});

it('the last picture is the same place at the end, also in a bookmark of an older version', () => {
  const cfi = 'epubcfi(/6/4!/4/2)';
  const row = (id: string, extra: Partial<Locator>) => ({ id, locator: at(1, 0, { snippet: '', ...extra }) }) as Bookmark;
  // The older version counted the white space around pictures: its offset in the book differs.
  const rows = [row('old', { cfi, progress: 1 - Number.EPSILON, globalCharOffset: 1012 }), row('end', { progress: 1 }), row('other', { cfi: 'epubcfi(/6/4!/4/4)', progress: 1 - Number.EPSILON })];
  const here = at(1, 0, { snippet: '', cfi, progress: 1, globalCharOffset: 1000 });
  expect(bookmarksInView(rows, here, () => false).map((r) => r.id)).toEqual(['old', 'end']);
});

it('asks for the end panel only once the end is at rest', () => {
  let now = 0;
  const end = new EndOfBook(() => now);
  const askedAt = (t: number) => {
    now = t;
    return end.asked();
  };
  expect(askedAt(0)).toBe(false);
  now = 1000;
  end.relocated(true);
  // The wheel goes on spinning, or the key is still held: one go, however long it takes.
  expect([1100, 1300, 1500, 1800].map(askedAt)).toEqual([false, false, false, false]);
  end.relocated(true);
  expect(askedAt(2300)).toBe(true);
  end.relocated(false);
  expect(askedAt(4000)).toBe(false);
});
