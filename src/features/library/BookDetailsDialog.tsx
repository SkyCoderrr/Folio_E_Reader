import type { BookRecord } from '@contract/types';
import { formatMinutes } from '../stats/format';
import { Button, Dialog, DialogClose } from '../../ui/kit';
import { BookCover } from './BookCover';
import {
  formatDate,
  formatFileSize,
  formatLastRead,
  isFinished,
  isNew,
  languageName,
  progressPercent,
} from './libraryModel';
import styles from './dialogs.module.css';

export function BookDetailsDialog({
  book,
  coverUrl,
  timeLeft,
  onClose,
  onOpen,
}: {
  book: BookRecord;
  coverUrl: string | null;
  timeLeft?: number;
  onClose(): void;
  onOpen(): void;
}) {
  const progress = isFinished(book)
    ? `Finished on ${formatDate(book.finishedAt!)}`
    : isNew(book)
      ? 'Not started'
      : `${progressPercent(book)}%${timeLeft === undefined ? '' : ` · ${formatMinutes(timeLeft)} left`}`;
  const facts: [string, string | null][] = [
    ['Progress', progress],
    ['Last read', book.lastOpenedAt === null ? null : formatLastRead(book.lastOpenedAt)],
    ['Added', formatDate(book.addedAt)],
    ['Language', languageName(book.language)],
    ['Length', book.totalChars ? `${book.totalChars.toLocaleString()} characters` : null],
    ['Format', `${book.format.toUpperCase()} · ${formatFileSize(book.fileSize)}`],
    ['File', book.fileName],
  ];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={book.title}
      description={book.author ?? 'Unknown author'}
      actions={
        <>
          <DialogClose>
            <Button variant="secondary">Close</Button>
          </DialogClose>
          <Button
            variant="primary"
            onClick={() => {
              onClose();
              onOpen();
            }}
          >
            Open
          </Button>
        </>
      }
    >
      <div className={styles.details}>
        <BookCover book={book} url={coverUrl} className={styles.detailsCover} />
        <dl className={styles.facts}>
          {facts.map(([name, value]) =>
            value === null ? null : (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ),
          )}
          {book.fileMissing ? (
            <div>
              <dt>Problem</dt>
              <dd className={styles.problem}>File missing</dd>
            </div>
          ) : null}
        </dl>
      </div>
    </Dialog>
  );
}
