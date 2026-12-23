import { convertFileSrc } from '@tauri-apps/api/core';
import type { BookRecord } from '@contract/types';
import { useBackLabel } from '../../state/navigation';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { formatMinutes } from '../stats/format';
import styles from './EndOfBook.module.css';

interface Props {
  book: BookRecord;
  title: string;
  /** Active reading time in this book; null when reading statistics are off. */
  readMs: number | null;
  onClose: () => void;
  onReadAgain: () => void;
  onLibrary: () => void;
}

/** Shown when the reader asks for a page after the last one. Closing it stays on the last page. */
export function EndOfBook({ book, title, readMs, onClose, onReadAgain, onLibrary }: Props) {
  return (
    <Dialog
      open
      title="The end"
      onOpenChange={(open) => !open && onClose()}
      actions={
        <div className={styles.actions}>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button onClick={onReadAgain}>Read again</Button>
          <Button variant="primary" onClick={onLibrary}>
            {useBackLabel()}
          </Button>
        </div>
      }
    >
      <div className={styles.book}>
        {book.coverPath ? (
          <img className={styles.cover} src={convertFileSrc(book.coverPath)} alt="" />
        ) : null}
        <div className={styles.text}>
          <p className={styles.title}>{title}</p>
          {book.author ? <p className={styles.detail}>{book.author}</p> : null}
          {readMs !== null && readMs >= 60_000 ? (
            <p className={styles.detail}>You read it for {formatMinutes(readMs)}.</p>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
