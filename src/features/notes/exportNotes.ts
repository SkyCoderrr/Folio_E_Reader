import { toast } from 'sonner';
import { textExport } from '../../ipc/commands';
import { errorCopy } from '../../ipc/errorCopy';
import { copyText } from '../reader-parts/clipboard';
import { exportName, notesMarkdown, notesPlain, type NotesOfBook } from './noteText';

/** The save dialog, and then the file. True when it was written; the reader is told either way. */
export async function exportNotes(books: readonly NotesOfBook[]): Promise<boolean> {
  try {
    const path = await textExport(exportName(books), notesMarkdown(books));
    if (path === null) return false; // cancelled: they know
    toast(`Saved as ${path.split(/[\\/]/).at(-1)}`, { id: 'notes-export' });
    return true;
  } catch (error) {
    console.warn('[notes] export', error);
    toast.error(errorCopy(error), { id: 'notes-export' });
    return false;
  }
}

export async function copyNotes(books: readonly NotesOfBook[]): Promise<void> {
  if (await copyText(notesPlain(books))) toast('Copied', { id: 'copy', duration: 2000 });
  else toast.error('The text could not be copied.', { id: 'copy' });
}
