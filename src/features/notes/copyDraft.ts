import { toast } from 'sonner';
import { copyFailed } from '../passages/passageActions';
import { copyText } from '../reader-parts/clipboard';
import { noteEditor } from './noteEditor';

/** Copies the note that could not be saved: it may belong to a book that is not on the screen. */
export async function copyDraft(): Promise<void> {
  const text = noteEditor.get()?.text.trim();
  if (!text) return;
  if (await copyText(text)) toast('Note copied', { id: 'copy', duration: 2000 });
  else copyFailed();
}
