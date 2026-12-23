import type { ReactNode } from 'react';
import { BooksTable, type BooksTableProps } from './BooksTable';
import { ReadingChart } from './ReadingChart';
import { StatsFrame } from './StatsFrame';
import { formatMinutes } from './format';
import { statsTotals } from './statsTotals';
import styles from './StatsPage.module.css';

/** View-model types; app/statsModel maps the contract's stats into them. */
export interface StatsDayVM {
  day: string; // local 'YYYY-MM-DD'
  activeMs: number;
  chars: number;
}
export interface StatsBookVM {
  bookId: string;
  title: string;
  activeMs: number;
  progress: number; // 0..1
  /** The book's finished mark. It stays when the reader goes back into the book. */
  finished?: boolean;
  /** ISO timestamp. */
  lastReadAt: string | null;
  /** Over the latest 30 active minutes; null until 5 active minutes (ST-05). */
  charsPerMin: number | null;
  language?: string | null;
  timeLeftMs?: number | null;
}
export interface StatsReportProps extends Pick<BooksTableProps, 'onOpenBook' | 'kept' | 'opening'> {
  /** Up to 30 consecutive days, oldest first; the last entry is today. */
  days: StatsDayVM[];
  /** Books with reading time. */
  books: StatsBookVM[];
  /** All reading time ever. Derived from `books` when omitted. */
  allTimeMs?: number;
  /** Finished books of the whole library. Derived from `books` when omitted. */
  booksFinished?: number;
  /** Shown above the figures (tracking is off). */
  notice?: ReactNode;
  /** Why nothing is here yet. */
  emptyHint?: string;
  /** BCP 47 tag for dates (default: the system locale). Tests pass 'en'. */
  locale?: string;
}

/** The numbers: totals, the last 30 days and the books. */
export function StatsReport({
  days,
  books,
  allTimeMs,
  booksFinished,
  onOpenBook,
  kept,
  opening,
  notice,
  emptyHint = 'Open a book and read for a while. Your time shows up here.',
  locale,
}: StatsReportProps) {
  const t = statsTotals(days, books);
  const all = allTimeMs ?? t.all;
  if (all === 0 && books.length === 0)
    return (
      <>
        {notice}
        <div className={styles.message} data-slot="stats-empty">
          <p className={styles.messageTitle}>No reading time yet</p>
          <p className={styles.messageHint}>{emptyHint}</p>
        </div>
      </>
    );
  const tiles: [string, string[]][] = [
    ['Today', [formatMinutes(t.today)]],
    ['Last 7 days', [formatMinutes(t.week)]],
    ['Last 30 days', [formatMinutes(t.month)]],
    ['All time', [formatMinutes(all)]],
    ['Books finished', [String(booksFinished ?? t.finished)]],
  ];
  if (t.speeds.length) tiles.push(['Average speed', t.speeds]);
  const readDays = days.filter((d) => d.activeMs > 0).length;
  return (
    <>
      {notice}
      <dl className={styles.tiles} aria-label="Totals">
        {tiles.map(([label, values]) => (
          <div key={label} className={styles.tile}>
            <dt className={styles.tileLabel}>{label}</dt>
            {values.map((value) => (
              <dd key={value} className={styles.tileValue}>
                <Figure text={value} />
              </dd>
            ))}
          </div>
        ))}
      </dl>
      <section aria-labelledby="stats-days">
        <div className={styles.head}>
          <h2 id="stats-days" className={styles.h2}>
            Last 30 days
          </h2>
          <span className={styles.headNote}>
            {readDays ? `Read on ${readDays} of ${days.length} days` : 'No reading in this time'}
          </span>
        </div>
        <ReadingChart days={days} locale={locale} />
      </section>
      <section aria-labelledby="stats-books">
        <div className={styles.head}>
          <h2 id="stats-books" className={styles.h2}>
            Books
          </h2>
        </div>
        <BooksTable
          books={books}
          onOpenBook={onOpenBook}
          kept={kept}
          opening={opening}
          locale={locale}
        />
      </section>
    </>
  );
}

/** "2 h 5 min": the numbers large, the units small. */
function Figure({ text }: { text: string }) {
  return text
    .split(/(\s*[a-z]+(?:\/[a-z]+)?\s*)/) // the spaces with the units, so they are small too
    .map((part, i) =>
      i % 2 ? (
        <span key={i} className={styles.unit}>
          {part}
        </span>
      ) : (
        part
      ),
    );
}

export function StatsPage({ onBack, ...report }: StatsReportProps & { onBack: () => void }) {
  return (
    <StatsFrame onBack={onBack}>
      <StatsReport {...report} />
    </StatsFrame>
  );
}
