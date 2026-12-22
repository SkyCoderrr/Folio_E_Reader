import type { BookRecord } from '@contract/types';
import { Button, Dialog, DialogClose } from '../../ui/kit';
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
    </Dialog>
  );
}
