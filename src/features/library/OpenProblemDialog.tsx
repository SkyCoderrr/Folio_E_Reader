import type { BookRecord } from '@contract/types';
import { isAppError } from '../../ipc/commands';
import { errorCopy } from '../../ipc/errorCopy';
import { Button, Dialog, DialogClose } from '../../ui/kit';

/** Why a book did not open, and what can be done about it. */
export function OpenProblemDialog({
  book,
  error,
  libraryOffline = false,
  onClose,
  onRetry,
  onAddAgain,
  onRemove,
}: {
  book: BookRecord;
  error: unknown;
  libraryOffline?: boolean;
  onClose(): void;
  onRetry(): void;
  onAddAgain(): void;
  onRemove(): void;
}) {
  const code = isAppError(error) ? error.code : null;
  const missing = code === 'BOOK_FILE_MISSING';
  const lost = missing && !libraryOffline;
  const unreadable =
    code === 'BOOK_DRM_PROTECTED' || code === 'BOOK_FIXED_LAYOUT' || code === 'EPUB_INVALID';
  const act = (run: () => void) => () => {
    onClose();
    run();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`“${book.title}” can’t be opened`}
      description={
        lost
          ? `Folio’s copy of this book is no longer in the library folder. Add the original file (${book.fileName}) again and you can read on: your position and bookmarks are kept.`
          : missing
            ? 'The library folder is unavailable. Reconnect the drive it is on, or choose another folder in Settings, then try again.'
            : `${errorCopy(error).replace(/([^.])$/, '$1.')}`
      }
      actions={
        <>
          <DialogClose>
            <Button variant="secondary">Close</Button>
          </DialogClose>
          {lost || unreadable ? (
            <Button variant="secondary" onClick={act(onRemove)}>
              Remove…
            </Button>
          ) : null}
          {lost ? (
            <Button variant="primary" onClick={act(onAddAgain)}>
              Add file again…
            </Button>
          ) : unreadable ? null : (
            <Button variant="primary" onClick={act(onRetry)}>
              Try again
            </Button>
          )}
        </>
      }
    />
  );
}
