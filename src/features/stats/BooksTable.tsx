import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, Check } from 'lucide-react';
import { DEFAULT_ORDER, nextOrder, orderBooks, type BookColumn } from './booksOrder';
import { formatDay, formatMinutes, formatPercent, formatSpeed, formatTimeLeft } from './format';
import type { StatsBookVM } from './StatsPage';
import styles from './BooksTable.module.css';

const COLUMNS: { id: BookColumn; label: string; wide?: boolean }[] = [
  { id: 'title', label: 'Title' },
  { id: 'lastRead', label: 'Last read' },
  { id: 'time', label: 'Time read' },
  { id: 'progress', label: 'Progress' },
  { id: 'speed', label: 'Speed', wide: true },
  { id: 'timeLeft', label: 'Time left', wide: true },
];

/** Every book with reading time. Narrow windows show speed and time left under the title. */
export function BooksTable({
  books,
  onOpenBook,
  locale,
}: {
  books: StatsBookVM[];
  onOpenBook: (bookId: string) => void;
  locale?: string;
}) {
  const [order, setOrder] = useState(DEFAULT_ORDER);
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
            <tr key={b.bookId} onClick={() => onOpenBook(b.bookId)}>
              <td>
                <button
                  type="button"
                  className={styles.link}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenBook(b.bookId);
                  }}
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
                {b.finished ? (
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
