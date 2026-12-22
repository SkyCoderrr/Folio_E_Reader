import type { BookRecord, StatsQueryResult } from '@contract/types';
import { timeLeftMs } from '../features/stats/format';
import type { StatsBookVM, StatsDayVM } from '../features/stats/StatsPage';

/** Days in the chart. */
const CHART_DAYS = 30;
/** The longest range the backend takes: ten years. */
const ALL_DAYS = 3660;

export function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
/**
 * Everything ever read. A book's time, last read, speed and time left only count the days asked for,
 * so a shorter range loses books that were put down for a while.
 */
export function statsRange(today = new Date()) {
  const start = new Date(today);
  start.setDate(start.getDate() - (ALL_DAYS - 1));
  return { fromDay: localDay(start), toDay: localDay(today) };
}
export function statsModel(
  result: StatsQueryResult,
  today = new Date(),
  library: BookRecord[] = [],
) {
  const byDay = new Map(result.days.map((d) => [d.day, d]));
  const days: StatsDayVM[] = Array.from({ length: CHART_DAYS }, (_, i) => {
    const date = new Date(today);
    date.setDate(date.getDate() - (CHART_DAYS - 1) + i);
    const day = localDay(date);
    const row = byDay.get(day);
    return { day, activeMs: row?.activeMs ?? 0, chars: row?.chars ?? 0 };
  });
  const records = new Map(library.map((r) => [r.id, r]));
  const books: StatsBookVM[] = result.books
    .filter((b) => b.activeMs > 0)
    .map((b) => {
      const rec = records.get(b.bookId);
      return {
        bookId: b.bookId,
        title: b.title,
        activeMs: b.activeMs,
        progress: b.progress,
        finished: b.finished,
        charsPerMin: b.charsPerMin,
        language: rec?.language ?? null,
        timeLeftMs: b.finished ? null : timeLeftMs({ ...b, totalChars: rec?.totalChars ?? null }),
        lastReadAt: b.lastReadAt === null ? null : new Date(b.lastReadAt).toISOString(),
      };
    });
  return {
    days,
    books,
    allTimeMs: result.totals.activeMs,
    booksFinished: result.books.filter((b) => b.finished).length,
  };
}

/** Per-book time left (ms) for the Library; only books with a known speed (5+ active minutes). */
export function timeLeftByBook(result: StatsQueryResult, library: BookRecord[]) {
  const stats = new Map(result.books.map((b) => [b.bookId, b]));
  const out: Record<string, number> = {};
  for (const rec of library) {
    const b = stats.get(rec.id);
    const v = b ? timeLeftMs({ ...b, totalChars: rec.totalChars }) : null;
    if (v !== null) out[rec.id] = v;
  }
  return out;
}
