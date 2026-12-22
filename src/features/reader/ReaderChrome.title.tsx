import type { ReactNode } from 'react';
import styles from './ReaderChrome.module.css';

/** Either can be cut off by the width of the window: the whole of it shows under the pointer. */
const whole = (text: ReactNode) => (typeof text === 'string' ? text : undefined);

/** Top-bar title: book title, then the current chapter in secondary text. */
export function ReaderTitle({ book, chapter }: { book: ReactNode; chapter?: ReactNode }) {
  return (
    <span className={styles.titleText}>
      <span className={styles.titleBook} title={whole(book)}>{book}</span>
      {chapter ? (
        <span className={styles.titleChapter} title={whole(chapter)}>
          {chapter}
        </span>
      ) : null}
    </span>
  );
}
