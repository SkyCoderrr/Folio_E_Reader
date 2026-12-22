import { useEffect, useState } from 'react';
import type { AnnotationCount, BookRecord } from '@contract/types';
import { annotationsCount } from '../../ipc/commands';
import { Button, Dialog, DialogClose } from '../../ui/kit';
import { copyDraft } from '../notes/copyDraft';
import { exportNotes } from '../notes/exportNotes';
import { failed, noteStore } from '../notes/noteStore';
import { noteEditor } from '../notes/noteEditor';
import { countNotes } from '../notes/noteText';
import { bookNoun } from './libraryModel';
import styles from './dialogs.module.css';

const SHOWN = 5;

/** Names what goes: with several books their titles, so nobody confirms a number. */
export function RemoveBooksDialog({
  books,
  onClose,
  onRemove,
}: {
  books: BookRecord[];
  onClose(): void;
  onRemove(ids: string[]): void;
}) {
  const one = books.length === 1;
  const rest = books.length - SHOWN;
  const [notes, setNotes] = useState<AnnotationCount[] | 'unknown'>([]);
  const sum = (key: 'highlights' | 'notes') =>
    notes === 'unknown' ? 0 : notes.reduce((n, b) => n + b[key], 0);
  const highlights = sum('highlights');
  const written = sum('notes');
  const ids = books.map((b) => b.id).join();
  const [unsaved] = useState(() => !!noteEditor.unsaved(books.map((b) => b.id))?.text.trim());
  useEffect(() => {
    let disposed = false;
    annotationsCount(ids.split(',')).then(
      (result) => !disposed && setNotes(result),
      (e: unknown) => {
        console.warn('[notes] count', e);
        if (!disposed) setNotes('unknown');
      },
    );
    return () => {
      disposed = true;
    };
  }, [ids]);
  const exportFirst = async () => {
    try {
      const all = await noteStore.list(one ? books[0]!.id : null);
      const of = all.books
        .filter((b) => ids.includes(b.bookId))
        .map((book) => ({ book, rows: all.annotations.filter((a) => a.bookId === book.bookId) }));
      await exportNotes(of);
    } catch (e) {
      failed('The highlights could not be read, so nothing was exported.', 'notes-export')(e);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Remove ${bookNoun(books)}?`}
      description={`This removes ${one ? 'the book' : 'these books'}, with ${one ? 'its' : 'their'} reading position, bookmarks, settings and reading statistics, and deletes ${one ? 'the copy' : 'the copies'} that Folio made. The original ${one ? 'file you added stays where it is' : 'files you added stay where they are'}. This can’t be undone.`}
      actions={
        <>
          <DialogClose>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button
            variant="danger"
            onClick={() => {
              onRemove(books.map((b) => b.id));
              onClose();
            }}
          >
            {one ? 'Remove book' : `Remove ${bookNoun(books)}`}
          </Button>
        </>
      }
    >
      {one ? null : (
        <ul className={styles.names}>
          {books.slice(0, rest === 1 ? SHOWN + 1 : SHOWN).map((b) => (
            <li key={b.id}>{b.title}</li>
          ))}
          {rest > 1 ? <li className={styles.rest}>and {rest.toLocaleString()} more</li> : null}
        </ul>
      )}
      {notes === 'unknown' ? (
        <p className={styles.notes}>Highlights and notes go too, if there are any.</p>
      ) : highlights ? (
        <div className={styles.notes}>
          <p>
            <strong>{countNotes(highlights, written)}</strong>{' '}
            {highlights + written === 1 ? 'goes' : 'go'} with {one ? 'it' : 'them'}.
          </p>
          <Button variant="secondary" onClick={() => void exportFirst()}>
            Export first…
          </Button>
        </div>
      ) : null}
      {unsaved && (
        <div className={styles.notes}>
          <p>A note you wrote could not be saved yet. It goes with {one ? 'the book' : 'them'}.</p>
          <Button variant="secondary" onClick={() => void copyDraft()}>
            Copy note
          </Button>
        </div>
      )}
    </Dialog>
  );
}
