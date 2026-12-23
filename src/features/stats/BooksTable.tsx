import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, Check } from 'lucide-react';
import { quietFocus } from '../../ui/quietFocus';
import { OpeningMark } from '../library/OpeningMark';
import { DEFAULT_ORDER, nextOrder, orderBooks, type BookColumn, type BookOrder } from './booksOrder';
import { formatDay, formatMinutes, formatPercent, formatSpeed, formatTimeLeft } from './format';
import type { StatsBookVM } from './StatsReport';
import styles from './BooksTable.module.css';

const COLUMNS: { id: BookColumn; label: string; wide?: boolean }[] = [
  { id: 'title', label: 'Title' },
  { id: 'lastRead', label: 'Last read' },
  { id: 'time', label: 'Time read' },
  { id: 'progress', label: 'Progress' },
  { id: 'speed', label: 'Speed', wide: true },
  { id: 'timeLeft', label: 'Time left', wide: true },
];

export interface BooksTableProps {
  books: StatsBookVM[];
  onOpenBook: (bookId: string, order: BookOrder) => void;
  /** The order, and the book that was opened from here: the keyboard begins on it. */
  kept?: { order: BookOrder; bookId: string };
  /** The book that takes a while to open. */
  opening?: string | null;
  locale?: string;
}

/** Every book with reading time. Narrow windows show speed and time left under the title. */
export function BooksTable({ books, onOpenBook, kept, opening, locale }: BooksTableProps) {
  const [order, setOrder] = useState(kept?.order ?? DEFAULT_ORDER);
  const from = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => quietFocus(from.current), []);
  const rows = useMemo(() => orderBooks(books, order), [books, order]);
  const Arrow = order.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          {COLUMNS.map(({ id, label, wide }) => (
            <th
              key={id}
              scope="col"
              className={clsx(wide && styles.wide)}
              aria-sort={
                order.column === id ? (order.dir === 'asc' ? 'ascending' : 'descending') : undefined
              }
            >
              <button
                type="button"
                className={styles.sort}
                onClick={() => setOrder(nextOrder(order, id))}
              >
                {label}
                <span className={styles.arrow} aria-hidden="true">
                  {order.column === id ? <Arrow size={14} strokeWidth={1.5} /> : null}
                </span>
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((b) => {
          const speed = formatSpeed(b.charsPerMin, b.language);
          const left = formatTimeLeft(b.finished ? null : (b.timeLeftMs ?? null));
          const more = [speed, left === '—' ? left : `${left} left`].filter((v) => v !== '—');
          return (
            <tr key={b.bookId} onClick={() => onOpenBook(b.bookId, order)}>
              <td>
                <button
                  type="button"
                  ref={b.bookId === kept?.bookId ? from : undefined}
                  className={styles.link}
                  aria-busy={b.bookId === opening || undefined}
                >
                  {b.title}
                </button>
                {more.length ? (
                  <div className={styles.more}>
                    {more.map((v, i) => (
                      <span key={v}>{i < more.length - 1 ? `${v} · ` : v}</span>
                    ))}
                  </div>
                ) : null}
              </td>
              <td>{formatDay(b.lastReadAt, locale)}</td>
              <td>{formatMinutes(b.activeMs)}</td>
              <td>
                {b.bookId === opening ? (
                  <OpeningMark />
                ) : b.finished ? (
                  <span className={styles.finished}>
                    <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                    Finished
                  </span>
                ) : (
                  formatPercent(b.progress)
                )}
              </td>
              <td className={styles.wide}>{speed}</td>
              <td className={styles.wide}>{left}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
