import type { BookRecord } from '@contract/types';
import { formatTimeLeft } from '../stats/format';
import { BookCover } from './BookCover';
import { OpeningMark } from './OpeningMark';
import { continueReading, progressPercent } from './libraryModel';
import styles from './ContinueShelf.module.css';

const MIN_CARD = 320;
const GAP = 16;

/** The books being read, the latest first. One click (or Enter) goes on reading. */
export function ContinueShelf({
  books,
  width,
  timeLeftMs,
  coverUrl,
  opening,
  onOpen,
  onMenu,
}: {
  books: BookRecord[];
  /** Room for the cards: only whole ones are shown, never a cut-off row. */
  width: number;
  timeLeftMs?: Record<string, number>;
  coverUrl(book: BookRecord): string | null;
  /** The book that takes a while to open. */
  opening?: string | null;
  onOpen(id: string): void;
  /** `keyboard`: asked for with a key, so the menu starts on its first command. */
  onMenu(id: string, x: number, y: number, from: HTMLElement, keyboard: boolean): void;
}) {
  const columns = Math.min(8, Math.max(1, Math.floor((width + GAP) / (MIN_CARD + GAP))));
  const recent = continueReading(books, columns);
  if (!recent.length) return null;
  return (
    <section className={styles.shelf} aria-labelledby="continue-reading">
      <h2 id="continue-reading" className={styles.heading}>
        Continue reading
      </h2>
      <ul
        className={styles.cards}
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {recent.map((b) => {
          const percent = progressPercent(b);
          const left = timeLeftMs?.[b.id];
          return (
            <li key={b.id} className={styles.item}>
              <button
                type="button"
                className={styles.card}
                data-continue={b.id}
                aria-busy={b.id === opening || undefined}
                aria-label={`Continue reading ${b.title}, ${percent}%`}
                onClick={() => onOpen(b.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  const card = e.currentTarget;
                  if (e.button === 2) return onMenu(b.id, e.clientX, e.clientY, card, false);
                  // Shift+F10 or the menu key: there is no pointer to open it at.
                  const r = card.getBoundingClientRect();
                  onMenu(b.id, r.left + 24, r.top + 24, card, true);
                }}
              >
                <BookCover book={b} url={coverUrl(b)} className={styles.cover} />
                <span className={styles.text}>
                  <span className={styles.title} title={b.title}>
                    {b.title}
                  </span>
                  <span className={styles.author}>{b.author ?? 'Unknown author'}</span>
                  <span className={styles.progress}>
                    <span>
                      {b.id === opening ? (
                        <OpeningMark />
                      ) : (
                        `${percent}%${left === undefined ? '' : ` · ${formatTimeLeft(left)} left`}`
                      )}
                    </span>
                    <span className={styles.bar}>
                      <span className={styles.fill} style={{ width: `${percent}%` }} />
                    </span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
