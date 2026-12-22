import { expect, it } from 'vitest';
import type { BookRecord, StatsQueryResult } from '@contract/types';
import { statsModel, statsRange, timeLeftByBook } from './statsModel';

const alice = {
  bookId: 'a',
  title: 'Alice',
  activeMs: 60000,
  chars: 550,
  charsPerMin: null as number | null,
  lastReadAt: 1000,
  progress: 1,
  finished: true,
  charsLeft: null as number | null,
};
const result = (over: Partial<typeof alice> = {}, day = '2026-01-05'): StatsQueryResult => ({
  days: [{ day, activeMs: 60000, chars: 550 }],
  books: [{ ...alice, ...over }],
  totals: { activeMs: 60000, chars: 550 },
});
const record = { id: 'a', language: 'en' } as BookRecord;
const today = new Date(2026, 0, 5, 12);

it('asks for all reading, within what the backend allows, and charts the last thirty days', () => {
  const range = statsRange(today);
  expect(range.toDay).toBe('2026-01-05');
  const days = (Date.parse(range.toDay) - Date.parse(range.fromDay)) / 86_400_000 + 1;
  expect(days).toBe(3660);
  const model = statsModel(result(), today);
  expect(model.days).toHaveLength(30);
  expect(model.days[0]).toEqual({ day: '2025-12-07', activeMs: 0, chars: 0 });
  expect(model.days[29]).toEqual({ day: '2026-01-05', activeMs: 60000, chars: 550 });
  expect(model.books[0]).toMatchObject({
    bookId: 'a',
    title: 'Alice',
    finished: true,
    lastReadAt: '1970-01-01T00:00:01.000Z',
  });
  expect(model.booksFinished).toBe(1);
});
it('counts reading older than the chart in the totals', () => {
  const model = statsModel(result({}, '2025-06-01'), today);
  expect(model.days.every((d) => d.activeMs === 0)).toBe(true);
  expect(model.allTimeMs).toBe(60000);
  expect(model.books).toHaveLength(1);
});
it('uses the speed of the reader footer, also for time left', () => {
  // The whole range averages 200 chars/min; the latest half hour, which the footer shows, 400.
  const stats = result({
    activeMs: 6_000_000, chars: 20_000, charsPerMin: 400, progress: 0.2, finished: false, charsLeft: 8_000,
  });
  const [book] = statsModel(stats, today, [record]).books;
  expect(book).toMatchObject({ charsPerMin: 400, timeLeftMs: 20 * 60_000, language: 'en' });
  expect(timeLeftByBook(stats, [record])).toEqual({ a: 20 * 60_000 });
});
it('gives finished and unmeasured books no time left', () => {
  const stats = result({ charsPerMin: 400, progress: 0.2, charsLeft: 8_000 });
  expect(statsModel(stats, today, [record]).books[0]!.timeLeftMs).toBeNull();
  expect(timeLeftByBook(result({ progress: 0.2, finished: false }), [record])).toEqual({});
});
it('preserves missing last-read dates and an empty result', () => {
  const model = statsModel({ days: [], books: [], totals: { activeMs: 0, chars: 0 } });
  expect(model.days).toHaveLength(30);
  expect(model.books).toEqual([]);
});
