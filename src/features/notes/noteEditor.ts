/**
 * The note that is being written: one at a time in the whole app, and not part of any screen, so
 * that it survives a change of the layout, a TXT that gets new pages, and a book that was closed
 * while the note could not be saved. What was typed is never dropped unless the reader says so.
 */
import type { Annotation, AnnotationAddArgs, AnnotationColor } from '@contract/types';
import { toast } from 'sonner';
import { errorCopy } from '../../ipc/errorCopy';
import type { Box } from './beside';
import { bothNotes, noteStore, tellJoined } from './noteStore';

export interface NoteDraft {
  /** Another number for every note that is opened. */
  id: number;
  bookId: string;
  quote: string;
  /** The highlight it belongs to; null while there is none: it is made together with the note. */
  row: Annotation | null;
  add: AnnotationAddArgs | null;
  /** Highlights that the new one runs over: it takes their place. */
  over: readonly Annotation[];
  /** The id of its highlight, if that was removed meanwhile: Undo may bring it back. */
  gone: string | null;
  text: string;
  color: AnnotationColor;
  /** The lines of the passage in the window when it was opened: the editor stays clear of them. */
  near: readonly Box[];
  saving: boolean;
  /** Closing was asked for while there are changes. */
  asking: boolean;
  /** Why it could not be saved. */
  problem: string | null;
}

let draft: NoteDraft | null = null;
let count = 0;
let writing: Promise<boolean> | null = null;
const listeners = new Set<() => void>();
const set = (next: NoteDraft | null) => {
  draft = next;
  listeners.forEach((fn) => fn());
};
const patch = (change: Partial<NoteDraft>) => draft && set({ ...draft, ...change });
/** As the library keeps it: a blank note is none. */
const noteOf = (text: string) => (text.trim() ? text.trimEnd() : null);

/** Something would be lost if it were closed now. The colour of a highlight still to be made is not. */
const changed = (d: NoteDraft | null = draft): boolean =>
  !!d &&
  (noteOf(d.text) !== ((d.row ?? d.add)?.note ?? null) ||
    (d.row !== null && d.color !== d.row.color));

async function write(): Promise<boolean> {
  const d = draft;
  if (!d) return true;
  const note = noteOf(d.text);
  patch({ saving: true, asking: false, problem: null });
  try {
    if (d.add && d.over.length)
      tellJoined(await noteStore.join({ ...d.add, color: d.color, note }, d.over));
    else if (d.add) await noteStore.add({ ...d.add, color: d.color, note });
    else if (d.row && changed(d))
      await noteStore.update(d.row.id, {
        ...(note !== d.row.note ? { note } : {}),
        ...(d.color !== d.row.color ? { color: d.color } : {}),
      });
    if (draft?.id === d.id) set(null);
    return true;
  } catch (error) {
    console.warn('[notes] save', error);
    if (draft?.id === d.id) patch({ saving: false, problem: errorCopy(error) });
    return false;
  }
}

/** What a note is written for: a highlight, or one that is made with it. */
export type Noted = { row: Annotation } | { add: AnnotationAddArgs; over?: readonly Annotation[] };

export const noteEditor = {
  get: (): NoteDraft | null => draft,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  changed: (): boolean => changed(),
  /** Before another is begun, one that was changed is saved. If that fails, it stays: false. */
  async free(): Promise<boolean> {
    if (changed() && !(await this.save())) {
      // It may belong to another book, where it is not on the screen.
      toast.error('The note you wrote before could not be saved, so this one has to wait.', {
        id: 'note-draft',
        action: { label: 'Discard it', onClick: () => set(null) },
      });
      return false;
    }
    return true;
  },
  async open(what: Noted, near: readonly Box[] = []): Promise<void> {
    // It is open already: what was typed goes on, with the keyboard in it again.
    if (draft?.row && 'row' in what && draft.row.id === what.row.id && !draft.saving)
      return void patch({ id: ++count, asking: false, near: near.length ? near : draft.near });
    if (!(await this.free())) return;
    // Its note may have been saved just now, by free().
    const row = 'row' in what ? (noteStore.get(what.row.id) ?? what.row) : null;
    const { bookId, quote, note, color } = row ?? (what as { add: AnnotationAddArgs }).add;
    set({
      id: ++count,
      bookId,
      quote,
      row,
      add: 'add' in what ? what.add : null,
      over: ('add' in what && what.over) || [],
      gone: null,
      text: note ?? '',
      color,
      near,
      saving: false,
      asking: false,
      problem: null,
    });
  },
  edit(change: Partial<Pick<NoteDraft, 'text' | 'color'>>): void {
    patch({ ...change, asking: false });
  },
  /** False when it could not be written: it is still there then, and says so. */
  save(): Promise<boolean> {
    writing ??= write().finally(() => (writing = null));
    return writing;
  },
  /** Escape. It stays open with a question when there are changes: false. */
  close(): boolean {
    if (!draft) return true;
    if (draft.saving) return false;
    if (changed()) {
      patch({ asking: true });
      return false;
    }
    set(null);
    return true;
  },
  discard: (): void => set(null),
  /** The book (or, without one, the app) is being left: what was typed is saved. */
  async leave(bookId?: string): Promise<void> {
    if (!draft || (bookId !== undefined && draft.bookId !== bookId)) return;
    if (!changed()) return set(null);
    if (!(await this.save()))
      toast.error('Your note could not be saved. It is still there when you open the book again.', {
        id: 'note-draft',
      });
  },
};

noteStore.subscribe((change) => {
  if (!draft) return;
  const { row } = draft;
  if (change.kind === 'gone') {
    if (change.row.id !== row?.id) return;
    if (!changed()) return set(null);
    // The words that were typed outlive the highlight: saved, they make it again.
    const { bookId, anchor, quote, prefix, suffix, color, note } = change.row;
    const add = { bookId, anchor, quote, prefix, suffix, color, note };
    set({ ...draft, row: null, add, gone: row.id });
  } else if (change.was !== undefined && change.was === draft.gone && !draft.saving)
    set({ ...draft, row: change.row, add: null, gone: null });
  else if (change.row.id === row?.id && !draft.saving) {
    const { note, color } = change.row;
    // A note that came back with Undo while this one is typed is not written over.
    const untouched = noteOf(draft.text) === row.note;
    const text = untouched ? (note ?? '') : (bothNotes(note, draft.text) ?? '');
    patch({
      row: change.row,
      ...(note !== row.note ? { text } : {}),
      ...(draft.color === row.color ? { color } : {}),
    });
  }
});
