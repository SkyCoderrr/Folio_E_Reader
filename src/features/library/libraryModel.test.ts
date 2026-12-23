import { formatDay } from '../stats/format';
import { describe, expect, it } from 'vitest';
import type { BookRecord } from '@contract/types';
import { readFileSync } from 'node:fs';
import { breakable, coverColor, coverTitleSize } from './coverModel';
import {
  continueReading,
  filterBooks,
  formatFileSize,
  formatLastRead,
  searchBooks,
  sortBooks,
  sortByColumn,
  statusText,
} from './libraryModel';

function book(o: Partial<BookRecord> & { id: string }): BookRecord {
  return {
    format: 'epub',
    title: o.id,
    author: null,
    language: null,
    fileName: o.id,
    filePath: o.id,
    fileSize: 1,
    fileMissing: false,
    coverPath: null,
    totalChars: null,
    progress: 0,
    addedAt: 0,
    lastOpenedAt: null,
    finishedAt: null,
    readingAgain: false,
    ...o,
  };
}
const ids = (bs: BookRecord[]) => bs.map((b) => b.id);

describe('sortBooks', () => {
  it('title uses numeric, case-insensitive collation', () => {
    const bs = [book({ id: 'b', title: 'Book 10' }), book({ id: 'a', title: 'book 2' })];
    expect(ids(sortBooks(bs, 'title', 'asc'))).toEqual(['a', 'b']);
    expect(ids(sortBooks(bs, 'title', 'desc'))).toEqual(['b', 'a']);
  });
  it('sorts Chinese titles by pinyin', () => {
    const bs = [
      book({ id: 'san', title: '三体' }),
      book({ id: 'hong', title: '红楼梦' }),
      book({ id: 'wei', title: '围城' }),
    ];
    expect(ids(sortBooks(bs, 'title', 'asc'))).toEqual(['hong', 'san', 'wei']);
  });
  it('lastRead puts never-opened books last in both directions', () => {
    const bs = [
      book({ id: 'never' }),
      book({ id: 'old', lastOpenedAt: 1 }),
      book({ id: 'new', lastOpenedAt: 9 }),
    ];
    expect(ids(sortBooks(bs, 'lastRead', 'desc'))).toEqual(['new', 'old', 'never']);
    expect(ids(sortBooks(bs, 'lastRead', 'asc'))).toEqual(['old', 'new', 'never']);
  });
  it('author puts missing authors last and does not mutate input', () => {
    const bs = [
      book({ id: 'x' }),
      book({ id: 'y', author: 'Zed' }),
      book({ id: 'z', author: 'Abe' }),
    ];
    expect(ids(sortBooks(bs, 'author', 'asc'))).toEqual(['z', 'y', 'x']);
    expect(ids(bs)).toEqual(['x', 'y', 'z']);
  });
});

describe('searchBooks / filterBooks', () => {
  const bs = [
    book({
      id: 'a',
      title: '三体',
      author: '刘慈欣',
      progress: 0.4,
      format: 'txt',
      lastOpenedAt: 3,
    }),
    book({ id: 'b', title: 'Dune', author: 'Frank Herbert' }),
    book({ id: 'c', title: 'Emma', progress: 1, finishedAt: 5 }),
  ];
  it('matches title or author, case-insensitively', () => {
    expect(ids(searchBooks(bs, 'dUN'))).toEqual(['b']);
    expect(ids(searchBooks(bs, 'herbert'))).toEqual(['b']);
    expect(ids(searchBooks(bs, '刘'))).toEqual(['a']);
    expect(ids(searchBooks(bs, '  '))).toEqual(['a', 'b', 'c']);
  });
  it('takes finished from finishedAt, not from the progress', () => {
    const marked = book({ id: 'm', progress: 0.3, finishedAt: 5 });
    const unmarked = book({ id: 'u', progress: 1, lastOpenedAt: 1 });
    expect(ids(filterBooks([marked, unmarked], 'finished', 'all'))).toEqual(['m']);
    expect(ids(filterBooks([marked, unmarked], 'reading', 'all'))).toEqual(['u']);
  });
  it('filters by progress and format', () => {
    expect(ids(filterBooks(bs, 'reading', 'all'))).toEqual(['a']);
    expect(ids(filterBooks(bs, 'unread', 'all'))).toEqual(['b']);
    expect(ids(filterBooks(bs, 'finished', 'all'))).toEqual(['c']);
    expect(ids(filterBooks(bs, 'all', 'txt'))).toEqual(['a']);
    const v = searchBooks(filterBooks(sortBooks(bs, 'title', 'asc'), 'all', 'epub'), 'e');
    expect(ids(v)).toEqual(['b', 'c']);
  });
});

it('search ignores accents and full-width forms, and wants every word somewhere', () => {
  const bs = [
    book({ id: 'jane', title: 'Jane Eyre', author: 'Charlotte Brontë' }),
    book({ id: 'dune', title: 'Dune', author: 'Frank Herbert' }),
    book({ id: 'file', title: '三体', fileName: 'three-body.txt' }),
  ];
  expect(ids(searchBooks(bs, 'Bronte'))).toEqual(['jane']);
  expect(ids(searchBooks(bs, 'ＤＵＮＥ'))).toEqual(['dune']);
  expect(ids(searchBooks(bs, 'herbert dune'))).toEqual(['dune']);
  expect(ids(searchBooks(bs, 'herbert eyre'))).toEqual([]);
  expect(ids(searchBooks(bs, 'three-body'))).toEqual(['file']);
  expect(ids(searchBooks(bs, 'txt'))).toEqual([]); // not every TXT book
});

it('an opened book at 0% is being read, not unread (contract: library_list)', () => {
  const bs = [book({ id: 'opened', lastOpenedAt: 1 }), book({ id: 'new' })];
  expect(ids(filterBooks(bs, 'unread', 'all'))).toEqual(['new']);
  expect(ids(filterBooks(bs, 'reading', 'all'))).toEqual(['opened']);
});

it('a finished book that is read again is in both filters and in Continue reading', () => {
  const again = book({ id: 'again', lastOpenedAt: 9, finishedAt: 5, progress: 0.3, readingAgain: true });
  const bs = [again, book({ id: 'looked', lastOpenedAt: 8, finishedAt: 5, progress: 0.3 })];
  expect(ids(filterBooks(bs, 'finished', 'all'))).toEqual(['again', 'looked']);
  expect(ids(filterBooks(bs, 'reading', 'all'))).toEqual(['again']);
  expect(ids(continueReading(bs, 5))).toEqual(['again']);
  expect(bs.map(statusText)).toEqual(['finished, 30% read again', 'finished']);
});

it('continues with the latest unfinished books that can be opened', () => {
  const bs = [
    book({ id: 'old', lastOpenedAt: 1 }),
    book({ id: 'done', lastOpenedAt: 9, finishedAt: 9 }),
    book({ id: 'gone', lastOpenedAt: 8, fileMissing: true }),
    book({ id: 'latest', lastOpenedAt: 7 }),
    book({ id: 'never' }),
  ];
  expect(ids(continueReading(bs, 5))).toEqual(['latest', 'old']);
  expect(ids(continueReading(bs, 1))).toEqual(['latest']);
});

describe('generated covers', () => {
  it('sizes the title so that its longest word fits on one line', () => {
    const size = (t: string) => coverTitleSize(t);
    // 0.58 em is a wide average for these letters; the line is 78% of the cover.
    for (const word of ['Middlemarch', 'Frankenstein', 'Underground', 'Donaudampfschifffahrt'])
      expect(size(word) * word.length * 0.5).toBeLessThanOrEqual(78);
    expect(size('Dune')).toBeGreaterThan(size('Great Expectations'));
    expect(size('三体')).toBeGreaterThan(size('一个很长很长的中文书名需要很多行才能放下'));
  });
  it('lets file-name titles wrap after their separators', () => {
    expect(breakable('my_long-file.name')).toBe('my_\u200blong-\u200bfile.\u200bname');
    expect(breakable('Dune')).toBe('Dune');
  });
  it('keeps the title readable on every cover colour', () => {
    const css = readFileSync('src/ui/tokens.css', 'utf8');
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const text = lum(/--text-1:\s*(#\w{6})/.exec(css)![1]!);
    const used = new Set(Array.from({ length: 400 }, (_, i) => coverColor(`book-${i}`)));
    expect(used.size).toBe(10);
    for (const name of used) {
      const hex = new RegExp(`${name.slice(4, -1)}:\\s*(#\\w{6})`).exec(css)![1]!;
      expect((text + 0.05) / (lum(hex) + 0.05)).toBeGreaterThanOrEqual(7);
    }
  });
});

it('formats file sizes', () => {
  expect(formatFileSize(500)).toBe('500 bytes');
  expect(formatFileSize(189_249)).toBe('185 KB');
  expect(formatFileSize(2.5 * 1024 * 1024)).toMatch(/^2[.,]5 MB$/);
});

describe('formatLastRead / coverColor', () => {
  // Local time: days change at the reader's midnight.
  const now = new Date(2026, 11, 22, 14, 0).getTime();
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).getTime();
  it('is relative up to 7 days', () => {
    expect(formatLastRead(null, now)).toBe('Never');
    expect(formatLastRead(now - 30_000, now)).toBe('Just now');
    expect(formatLastRead(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(formatLastRead(now - 3 * 3_600_000, now)).toBe('3 h ago');
    expect(formatLastRead(now - 86_400_000, now)).toBe('Yesterday');
    expect(formatLastRead(now - 4 * 86_400_000, now)).toBe('4 days ago');
    expect(formatLastRead(now - 9 * 86_400_000, now)).not.toMatch(/ago/);
  });
  it('counts calendar days, as the statistics do', () => {
    const ts = [at(21, 23), at(21, 1), at(20, 23), at(20, 1), at(15, 23), at(14, 23)];
    expect(ts.slice(0, 5).map((t) => formatLastRead(t, now))).toEqual([
      'Yesterday',
      'Yesterday',
      '2 days ago',
      '2 days ago',
      '7 days ago',
    ]);
    expect(formatLastRead(ts[5]!, now)).toContain('14');
    for (const t of ts)
      expect(formatLastRead(t, now) === 'Yesterday').toBe(
        formatDay(new Date(t).toISOString(), 'en', new Date(now)) === 'Yesterday',
      );
    // Just past midnight.
    expect(formatLastRead(at(21, 23), at(22, 0))).toBe('Yesterday');
  });
  it('cover colour is stable per id', () => {
    expect(coverColor('x')).toBe(coverColor('x'));
    expect(coverColor('x')).toMatch(/^var\(--cover-\d+\)$/);
  });
});

it('sorts Format and Time left, unknown time last', () => {
  const rows = [book({ id: 'a', format: 'txt' }), book({ id: 'b' }), book({ id: 'c' })];
  const left = { a: 5, c: 1 };
  expect(ids(sortByColumn(rows, { key: 'format', dir: 'asc' }))).toEqual(['b', 'c', 'a']);
  expect(ids(sortByColumn(rows, { key: 'timeLeft', dir: 'asc' }, left))).toEqual(['c', 'a', 'b']);
  expect(ids(sortByColumn(rows, { key: 'timeLeft', dir: 'desc' }, left))).toEqual(['a', 'c', 'b']);
});
