import { memo, useState } from 'react';
import clsx from 'clsx';
import { FileX } from 'lucide-react';
import type { BookRecord } from '@contract/types';
import { breakable, coverColor, coverTitleSize } from './coverModel';
import styles from './BookCover.module.css';

/**
 * The cover image, or a typographic one (title and author on a muted cloth colour) when the book has
 * none or its image does not load. Decorative: the title and author always stand next to it too.
 * `thumb`: list size, where only the first letter fits.
 */
export const BookCover = memo(function BookCover({
  book,
  url,
  thumb = false,
  className,
}: {
  book: BookRecord;
  url: string | null;
  thumb?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div
      className={clsx(styles.cover, className)}
      data-testid="cover"
      data-missing={book.fileMissing || undefined}
      aria-hidden
    >
      {url && url !== failed ? (
        <img
          className={styles.image}
          src={url}
          alt=""
          draggable={false}
          decoding="async"
          onError={() => setFailed(url)}
        />
      ) : (
        <div className={styles.generated} style={{ backgroundColor: coverColor(book.id) }}>
          {thumb ? (
            <span className={styles.initial}>{[...book.title.trim()][0]?.toLocaleUpperCase()}</span>
          ) : (
            <>
              <span
                className={styles.title}
                style={{ fontSize: `${coverTitleSize(book.title)}cqi` }}
              >
                {breakable(book.title)}
              </span>
              <span className={styles.rule} />
              {book.author ? <span className={styles.author}>{book.author}</span> : null}
            </>
          )}
        </div>
      )}
      {book.fileMissing && !thumb ? (
        <span className={styles.missing}>
          <FileX size={20} strokeWidth={1.5} />
        </span>
      ) : null}
    </div>
  );
});
