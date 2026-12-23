import { memo } from 'react';
import clsx from 'clsx';
import { Check, Ellipsis } from 'lucide-react';
import type { BookRecord } from '@contract/types';
import { formatTimeLeft } from '../stats/format';
import { BookCover } from './BookCover';
import { OpeningMark } from './OpeningMark';
import {
  defaultSortDir,
  formatDate,
  formatLastRead,
  isFinished,
  isNew,
  optionId,
  progressPercent,
  sortInfo,
  statusText,
  type SortDir,
  type SortKey,
} from './libraryModel';
import styles from './BookItems.module.css';

function Progress({ book, opening }: { book: BookRecord; opening: boolean }) {
  if (opening) return <OpeningMark />;
  if (book.fileMissing) return <span className={styles.missing}>File missing</span>;
  const percent = progressPercent(book);
  if (isFinished(book))
    return (
      <>
        <span className={styles.finished}>
          <Check size={14} strokeWidth={2} />
          Finished
        </span>
        {book.readingAgain && <span className={clsx(styles.percent, styles.again)}>{percent}%</span>}
      </>
    );
  if (isNew(book)) return <span className={styles.new}>New</span>;
  return (
    <>
      <span className={styles.bar}>
        <span className={styles.fill} style={{ width: `${percent}%` }} />
      </span>
      <span className={styles.percent}>{percent}%</span>
    </>
  );
}

/** Pointer only: Shift+F10 opens the same menu, so it is no tab stop and not part of the option. */
const more = (
  <button type="button" className={styles.more} data-more tabIndex={-1} aria-hidden>
    <Ellipsis size={16} strokeWidth={1.5} />
  </button>
);

export interface BookItemProps {
  book: BookRecord;
  url: string | null;
  index: number;
  count: number;
  selected: boolean;
  active: boolean;
  /** Its menu is open. */
  menu: boolean;
  /** It takes a while to open. */
  opening: boolean;
}
/** Clicks, double-clicks and menus are handled once, by the listbox (`data-book-id`). */
const option = ({ book, index, count, selected, active, menu, opening }: BookItemProps) => ({
  id: optionId(book.id),
  role: 'option' as const,
  'aria-label': [book.title, book.author, statusText(book)].filter(Boolean).join(', '),
  'aria-selected': selected,
  'aria-busy': opening || undefined,
  'aria-setsize': count,
  'aria-posinset': index + 1,
  'data-book-id': book.id,
  'data-active': active,
  'data-menu': menu,
});

export const BookCard = memo(function BookCard(p: BookItemProps) {
  const { book } = p;
  return (
    <div className={clsx(styles.item, styles.card)} {...option(p)}>
      <BookCover book={book} url={p.url} />
      {more}
      <div className={styles.cardText}>
        <div className={styles.title} title={book.title}>
          {book.title}
        </div>
        <div className={styles.author}>{book.author ?? 'Unknown author'}</div>
        <div className={styles.meta}>
          <Progress book={book} opening={p.opening} />
        </div>
      </div>
    </div>
  );
});

export const BookRow = memo(function BookRow(p: BookItemProps & { timeLeft: number | undefined }) {
  const { book } = p;
  return (
    <div className={clsx(styles.item, styles.row)} {...option(p)}>
      <BookCover book={book} url={p.url} thumb />
      <span className={styles.names}>
        <span className={styles.rowTitle} title={book.title}>
          {book.title}
        </span>
        <span className={styles.rowAuthor}>{book.author ?? 'Unknown author'}</span>
      </span>
      <span className={clsx(styles.cell, styles.colAuthor)}>{book.author ?? '—'}</span>
      <span className={clsx(styles.cell, styles.colFormat)}>{book.format.toUpperCase()}</span>
      <span className={styles.meta}>
        <Progress book={book} opening={p.opening} />
      </span>
      <span className={clsx(styles.cell, styles.colRead)}>{formatLastRead(book.lastOpenedAt)}</span>
      <span className={clsx(styles.cell, styles.colAdded)}>{formatDate(book.addedAt)}</span>
      <span className={clsx(styles.cell, styles.colLeft)}>
        {formatTimeLeft(p.timeLeft ?? null)}
      </span>
      {more}
    </div>
  );
});

/** The cells of a row after the cover, and the class that hides each at narrow widths. */
const COLUMNS: { key: SortKey; label?: string; className?: string }[] = [
  { key: 'title' },
  { key: 'author', className: styles.colAuthor },
  { key: 'format', className: styles.colFormat },
  { key: 'progress' },
  { key: 'lastRead', className: styles.colRead },
  { key: 'added', label: 'Added', className: styles.colAdded },
  { key: 'timeLeft', className: styles.colLeft },
];

export function ListHeader({
  sort,
  dir,
  onSort,
}: {
  sort: SortKey;
  dir: SortDir;
  onSort: (sort: SortKey, dir: SortDir) => void;
}) {
  return (
    <div className={clsx(styles.row, styles.head)} role="group" aria-label="Sort by">
      <span />
      {COLUMNS.map(({ key, label, className }) => {
        const active = key === sort;
        const info = sortInfo(key);
        return (
          <button
            key={key}
            type="button"
            className={clsx(styles.headBtn, className)}
            aria-pressed={active}
            aria-label={active ? `${info.label}, ${info.order[dir === 'asc' ? 0 : 1]}` : info.label}
            onClick={() =>
              onSort(key, active ? (dir === 'asc' ? 'desc' : 'asc') : defaultSortDir(key))
            }
          >
            {label ?? info.label}
            {active ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
          </button>
        );
      })}
      <span />
    </div>
  );
}
