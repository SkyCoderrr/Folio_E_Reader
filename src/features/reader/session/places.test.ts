import { describe, expect, it } from 'vitest';
import type { Bookmark, Locator } from '@contract/types';
import { buildTocSpans } from '../../toc/tocModel';
import { bookmarksInView } from './bookmarksInView';
import { EndOfBook } from './endOfBook';
import { chapterAt, chapterTicks, locatorAt, positionAt, progressOf } from './places';
import { charsBetween, screenChars } from './screens';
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
  expect(chapterTicks(spans, 10)).toEqual([0.1, 0.3, 0.5, 0.7]);
  const nested = spans.map((s, i) => (i === 1 || i === 2 ? { ...s, key: `0.${i}` } : s));
  expect(chapterTicks(nested, 3)).toEqual([0.1, 0.7]);
  expect(chapterTicks(spans, 3)).toEqual([]);
});

describe('timeLeft', () => {
  const left = (position: Locator, currentKey: string | null) =>
    timeLeft({
      charsPerMin: 100,
      position,
      totalChars: 10_000,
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

it('measures distance in the best unit both places have', () => {
  expect(
    charsBetween(at(0, 0, { globalCharOffset: 10 }), at(2, 0, { globalCharOffset: 7010 }), 1),
  ).toBe(7000);
  expect(charsBetween(at(1, 100), at(1, 400), 1)).toBe(300);
  expect(charsBetween(at(0, 0), at(2, 0), 10_000)).toBeCloseTo(7000);
});

it('a page is bookmarked when any bookmark is visible on it, or sits exactly here', () => {
  const row = (id: string, locator: Locator) => ({ id, locator }) as Bookmark;
  const rows = [row('a', at(1, 100)), row('b', at(1, 130)), row('c', at(1, 900))];
  const visible = (l: Locator) => l.charOffset >= 120 && l.charOffset < 500;
  expect(bookmarksInView(rows, at(1, 120), visible).map((r) => r.id)).toEqual(['b']);
  expect(bookmarksInView(rows, at(1, 900), () => false).map((r) => r.id)).toEqual(['c']);
});

it('asks for the end panel only once the end is at rest', () => {
  let now = 0;
  const end = new EndOfBook(() => now);
  expect(end.rests()).toBe(false);
  end.relocated(true);
  now = 100;
  expect(end.rests()).toBe(false); // still paging fast
  end.relocated(true);
  now = 320;
  expect(end.rests()).toBe(true);
  end.relocated(false);
  expect(end.rests()).toBe(false);
});
