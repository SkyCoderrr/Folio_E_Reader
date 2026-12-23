// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StatsReport, type StatsBookVM, type StatsDayVM } from './StatsReport';
import { DEFAULT_ORDER, nextOrder, orderBooks } from './booksOrder';
import { timeTicks } from './chartScale';
import { averageSpeeds } from './statsTotals';
import { formatDay, formatMinutes, formatSpeed, formatTimeLeft, timeLeftMs } from './format';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const MIN = 60_000;
const book = (title: string, over: Partial<StatsBookVM> = {}): StatsBookVM => ({
  bookId: title,
  title,
  activeMs: 30 * MIN,
  progress: 0.5,
  lastReadAt: '2026-12-01T12:00:00Z',
  charsPerMin: null,
  language: 'en',
  ...over,
});
const days = (minutes: number[]): StatsDayVM[] =>
  minutes.map((m, i) => ({ day: `2026-12-${String(i + 1).padStart(2, '0')}`, activeMs: m * MIN, chars: 0 }));
const titles = () => [...host.querySelectorAll('tbody button')].map((b) => b.textContent);
const header = (label: string) =>
  [...host.querySelectorAll<HTMLElement>('thead button')].find((b) => b.textContent === label)!;
const show = (books: StatsBookVM[], ms = [0, 63]) =>
  act(() =>
    root.render(<StatsReport days={days(ms)} books={books} onOpenBook={() => {}} locale="en" />),
  );

it('averages words and characters apart, the most read language first', () => {
  const books = [
    book('en', { charsPerMin: 1375, activeMs: 30 * MIN }),
    book('zh', { charsPerMin: 400, activeMs: 20 * MIN, language: 'zh-Hans' }),
  ];
  expect(averageSpeeds(books)).toEqual(['250 words/min', '400 chars/min']);
  expect(averageSpeeds([book('x')])).toEqual([]);
});

it('sorts by last read, and by a heading in both directions', () => {
  show([
    book('Old', { lastReadAt: '2026-11-01T00:00:00Z', activeMs: 90 * MIN }),
    book('New', { lastReadAt: '2026-12-20T00:00:00Z', activeMs: 5 * MIN }),
    book('Mid', { lastReadAt: '2026-12-02T00:00:00Z', activeMs: 60 * MIN }),
  ]);
  expect(titles()).toEqual(['New', 'Mid', 'Old']);
  expect(host.querySelector('[aria-sort]')?.textContent).toBe('Last read');
  act(() => header('Time read').click());
  expect(titles()).toEqual(['Old', 'Mid', 'New']);
  act(() => header('Time read').click());
  expect(titles()).toEqual(['New', 'Mid', 'Old']);
  expect(host.querySelector('[aria-sort]')?.getAttribute('aria-sort')).toBe('ascending');
});

it('keeps books without a value last in both directions', () => {
  const books = [book('none'), book('slow', { charsPerMin: 100 }), book('fast', { charsPerMin: 900 })];
  const by = (dir: 'asc' | 'desc') => orderBooks(books, { column: 'speed', dir }).map((b) => b.title);
  expect(by('desc')).toEqual(['fast', 'slow', 'none']);
  expect(by('asc')).toEqual(['slow', 'fast', 'none']);
  expect(nextOrder(DEFAULT_ORDER, 'title')).toEqual({ column: 'title', dir: 'asc' });
});

it('marks finished books by their mark, not by their position, and gives them no time left', () => {
  show([
    book('Done', { finished: true, progress: 0.2, timeLeftMs: 5 * MIN, charsPerMin: 1000 }),
    book('At the end', { progress: 1 }),
  ]);
  const row = (t: string) => [...host.querySelectorAll('tbody tr')].find((r) => r.textContent?.includes(t))!;
  expect(row('Done').textContent).toContain('Finished');
  expect(row('Done').textContent).not.toContain('left');
  expect(row('At the end').textContent).not.toContain('Finished');
  expect(host.querySelector('dl')!.textContent).toContain('Books finished1');
});

it('says every day in words, draws nothing for an empty one, and moves by arrow keys', () => {
  show([book('A')], [0, 63, 12]);
  const cols = [...host.querySelectorAll<HTMLElement>('[data-slot="bar"]')];
  expect(cols.map((c) => c.getAttribute('aria-label'))).toEqual([
    'Tue, Dec 1: No reading',
    'Wed, Dec 2: 1 h 3 min',
    'Today: 12 min',
  ]);
  expect(cols[0]!.childElementCount).toBe(0);
  expect(cols[1]!.childElementCount).toBe(1);
  expect(cols.map((c) => c.tabIndex)).toEqual([-1, -1, 0]);
  act(() => cols[2]!.focus());
  act(() => void cols[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
  expect(document.activeElement).toBe(cols[1]);
  expect(cols.map((c) => c.tabIndex)).toEqual([-1, 0, -1]);
});

it('picks round gridlines', () => {
  const min = (ms: number) => timeTicks(ms * MIN).map((t) => t / MIN);
  expect(min(0)).toEqual([0, 5]);
  expect(min(63)).toEqual([0, 20, 40, 60, 80]);
  expect(min(100)).toEqual([0, 30, 60, 90, 120]);
  expect(min(1440)).toEqual([0, 360, 720, 1080, 1440]);
});

it('names the last read day by the local calendar', () => {
  const now = new Date(2026, 11, 22, 7);
  const at = (d: Date) => formatDay(d.toISOString(), 'en', now);
  expect(at(new Date(2026, 11, 22, 0, 5))).toBe('Today');
  expect(at(new Date(2026, 11, 21, 23, 55))).toBe('Yesterday');
  expect(at(new Date(2026, 11, 12))).toBe('Dec 12');
  expect(at(new Date(2025, 11, 12))).toBe('Dec 12, 2025');
  expect(formatDay(null)).toBe('—');
  expect(formatTimeLeft(20_000)).toBe('Less than a minute');
  expect(formatTimeLeft(125 * MIN)).toBe('2 h 5 min');
});

it('opens a book once, from the row or its title', () => {
  const onOpenBook = vi.fn();
  act(() => root.render(<StatsReport days={days([5])} books={[book('A')]} onOpenBook={onOpenBook} />));
  act(() => host.querySelector<HTMLElement>('tbody button')!.click());
  expect(onOpenBook).toHaveBeenCalledExactlyOnceWith('A', expect.anything());
  act(() => host.querySelector<HTMLElement>('tbody td:last-child')!.click());
  expect(onOpenBook).toHaveBeenCalledTimes(2);
});

const noop = () => {};

describe('StatsReport', () => {
  it('renders bars, totals and the book table', () => {
    const days = Array.from({ length: 30 }, (_, i) => ({
      day: `2026-10-${String(i + 1).padStart(2, '0')}`,
      activeMs: i === 29 ? 1_800_000 : 600_000,
      chars: 1000,
    }));
    const html = renderToStaticMarkup(
      <StatsReport
        days={days}
        books={[
          {
            bookId: 'a',
            title: 'Moby',
            activeMs: 9_000_000,
            progress: 0.4,
            lastReadAt: '2026-10-30T12:00:00Z',
            charsPerMin: 900,
          },
        ]}
        onOpenBook={noop}
        locale="en"
      />,
    );
    expect(html.match(/data-slot="bar"/g)).toHaveLength(30);
    expect(html).toContain('Today: 30 min');
    expect(html).toContain('Moby');
    expect(html).toContain('40%');
    expect(html).toContain('Last 7 days');
    expect(html).toContain('Oct 2'); // four weeks before the last day
    expect(html).toContain('Today');
    expect(html).toContain('900 chars/min');
  });

  it('shows the empty state without data', () => {
    const html = renderToStaticMarkup(
      <StatsReport days={[]} books={[]} onOpenBook={noop} />,
    );
    expect(html).toContain('data-slot="stats-empty"');
    expect(html).not.toContain('data-slot="bar"');
  });
});

describe('stats formats', () => {
  it('formats sub-minute durations, word speeds, time left and hides the unqualified average', () => {
    expect(formatMinutes(20_000)).toBe('< 1 min');
    expect(formatMinutes(0)).toBe('0 min');
    expect(formatSpeed(1100, 'en')).toBe('200 words/min');
    expect(formatSpeed(1100, 'zh-Hans')).toBe('1,100 chars/min');
    expect(
      timeLeftMs({ charsPerMin: null, charsLeft: 5_000 }),
    ).toBeNull();
    expect(timeLeftMs({ charsPerMin: 600, charsLeft: 6_000 })).toBe(600_000);
    const days = [{ day: '2026-10-30', activeMs: 20_000, chars: 500 }];
    const html = renderToStaticMarkup(
      <StatsReport
        days={days}
        books={[
          {
            bookId: 'a',
            title: 'Alice',
            activeMs: 20_000,
            progress: 0.1,
            lastReadAt: null,
            charsPerMin: null,
          },
        ]}
        onOpenBook={noop}
      />,
    );
    expect(html).toContain('&lt; 1 min');
    expect(html).not.toContain('Average speed');
  });
});
