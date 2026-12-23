import type { StatsBookVM } from './StatsReport';

export type BookColumn = 'title' | 'lastRead' | 'time' | 'progress' | 'speed' | 'timeLeft';
export interface BookOrder {
  column: BookColumn;
  dir: 'asc' | 'desc';
}
export const DEFAULT_ORDER: BookOrder = { column: 'lastRead', dir: 'desc' };

const VALUE: Record<Exclude<BookColumn, 'title'>, (b: StatsBookVM) => number | null> = {
  lastRead: (b) => (b.lastReadAt ? Date.parse(b.lastReadAt) : null),
  time: (b) => b.activeMs,
  progress: (b) => (b.finished ? 1 : b.progress),
  speed: (b) => b.charsPerMin,
  timeLeft: (b) => b.timeLeftMs ?? null,
};

/** Sorted copy. Books without a value go last in both directions; ties are by title. */
export function orderBooks(books: StatsBookVM[], { column, dir }: BookOrder): StatsBookVM[] {
  const sign = dir === 'asc' ? 1 : -1;
  const byTitle = (a: StatsBookVM, b: StatsBookVM) =>
    a.title.localeCompare(b.title, undefined, { numeric: true });
  if (column === 'title') return [...books].sort((a, b) => sign * byTitle(a, b));
  const value = VALUE[column];
  return [...books].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === y) return byTitle(a, b);
    if (x === null) return 1;
    if (y === null) return -1;
    return sign * (x - y);
  });
}

/** Clicking a heading: its natural direction first (names A to Z, numbers from the top), then back. */
export function nextOrder(order: BookOrder, column: BookColumn): BookOrder {
  if (order.column !== column) return { column, dir: column === 'title' ? 'asc' : 'desc' };
  return { column, dir: order.dir === 'asc' ? 'desc' : 'asc' };
}
