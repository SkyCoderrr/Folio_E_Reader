import type { ImportFailure } from '@contract/types';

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
