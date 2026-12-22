import type { BookRecord, ImportFailure, LibrarySetFolderResult } from '@contract/types';

/** What an import job did. `known` books were in the library already; `restored` got their file back. */
export interface ImportReport {
  added: number;
  known: number;
  restored: number;
  unsupported: string[];
  failed: ImportFailure[];
}

const books = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'book' : 'books'}`;

/** One line for a toast; only what happened, never a zero. `title`: the book, when there is one. */
export function importSummary(r: ImportReport, title?: string): string {
  const missed = r.failed.length + r.unsupported.length;
  const only = title !== undefined && r.added + r.known + r.restored === 1 ? `“${title}”` : null;
  const parts = [
    r.added ? `Added ${only ?? books(r.added)}` : '',
    r.restored ? `Restored ${only ?? books(r.restored)}` : '',
    r.known ? `${only ?? books(r.known)} already in your library` : '',
    missed ? `${missed.toLocaleString()} ${missed === 1 ? 'file' : 'files'} not added` : '',
  ].filter(Boolean);
  if (!r.added && !r.restored && r.known && !missed)
    return only
      ? `${only} is already in your library`
      : `${books(r.known)} already in your library`;
  return parts.join(' · ') || 'No books found';
}

/** “A”, “B” and 3 more books */
export const bookNames = (list: BookRecord[]) => {
  const names = list.map((b) => `“${b.title}”`);
  return names.length > 3
    ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more books`
    : names.join(', ');
};

/** The library has a new folder, but not every book could be moved there. */
export function moveSummary(
  { moved, failed }: Pick<LibrarySetFolderResult, 'moved' | 'failed'>,
  library: BookRecord[],
): string {
  const ids = new Set(failed.map((f) => f.bookId));
  const names = bookNames(library.filter((b) => ids.has(b.id)));
  const one = ids.size === 1;
  return [
    'The library folder was changed.',
    moved ? `${books(moved)} ${moved === 1 ? 'was' : 'were'} moved.` : '',
    `${books(ids.size)} could not be moved and ${one ? 'is' : 'are'} still in the old folder${names ? `: ${names}` : ''}.`,
    `Folio will try again when you open ${one ? 'it' : 'them'}, and the next time it starts.`,
  ]
    .filter(Boolean)
    .join(' ');
}

export const mergeReports = (a: ImportReport | null, b: ImportReport): ImportReport =>
  a
    ? {
        added: a.added + b.added,
        known: a.known + b.known,
        restored: a.restored + b.restored,
        unsupported: [...a.unsupported, ...b.unsupported],
        failed: [...a.failed, ...b.failed],
      }
    : b;
