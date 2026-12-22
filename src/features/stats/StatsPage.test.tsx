import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatsPage } from './StatsPage';
import { formatMinutes, formatSpeed, timeLeftMs } from './format';

const noop = () => {};

describe('StatsPage', () => {
  it('renders bars, totals and the book table', () => {
    const days = Array.from({ length: 30 }, (_, i) => ({
      day: `2026-10-${String(i + 1).padStart(2, '0')}`,
      activeMs: i === 29 ? 1_800_000 : 600_000,
      chars: 1000,
    }));
    const html = renderToStaticMarkup(
      <StatsPage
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
        onBack={noop}
        onOpenBook={noop}
        locale="en"
      />,
    );
    expect(html.match(/data-slot="bar"/g)).toHaveLength(30);
    expect(html).toContain('Today: 30 min');
    expect(html).toContain('Moby');
    expect(html).toContain('40%');
    expect(html).toContain('Last 7 days');
    expect(html).toContain('Reading stats');
    expect(html).not.toContain('Folio');
    expect(html).toContain('Oct 2'); // four weeks before the last day
    expect(html).toContain('Today');
    expect(html).toContain('900 chars/min');
  });

  it('shows the empty state without data', () => {
    const html = renderToStaticMarkup(
      <StatsPage days={[]} books={[]} onBack={noop} onOpenBook={noop} />,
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
      timeLeftMs({ charsPerMin: null, progress: 0.5, totalChars: 10_000 }),
    ).toBeNull();
    expect(timeLeftMs({ charsPerMin: 600, progress: 0.5, totalChars: 12_000 })).toBe(600_000);
    const days = [{ day: '2026-10-30', activeMs: 20_000, chars: 500 }];
    const html = renderToStaticMarkup(
      <StatsPage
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
        onBack={noop}
        onOpenBook={noop}
      />,
    );
    expect(html).toContain('&lt; 1 min');
    expect(html).not.toContain('Average speed');
  });
});
