/**
 * Every write of highlights and notes, one after the other, and the news of it for whoever shows them:
 * the open book and the Notes screen. A change is always made from the row the last write returned
 * (contract/commands.md: a change made from an older one is refused, never merged).
 */
import type {
  Annotation,
  AnnotationAddArgs,
  AnnotationColor,
  AnnotationPatch,
  AnnotationsListResult,
} from '@contract/types';
import { toast } from 'sonner';
import {
  annotationAdd,
  annotationRemove,
  annotationsList,
  annotationUpdate,
  isAppError,
} from '../../ipc/commands';

export type NoteChange =
  /** Added or changed. `was`: the id it had before it was removed; an id is never used again. */
  { kind: 'put'; row: Annotation; was?: string } | { kind: 'gone'; row: Annotation };

const rows = new Map<string, Annotation>();
const listeners = new Set<(change: NoteChange) => void>();
let queue: Promise<unknown> = Promise.resolve();
/** The colour used last: the one a new highlight gets. Until one is used, that of the newest one. */
let lastColor: AnnotationColor | null = null;

/** After every write before it, whether that worked or not. */
function enqueue<T>(write: () => Promise<T>): Promise<T> {
  const run = queue.then(write);
  queue = run.catch(() => undefined);
  return run;
}
function tell(change: NoteChange): void {
  if (change.kind === 'put') rows.set(change.row.id, change.row);
  else rows.delete(change.row.id);
  listeners.forEach((fn) => fn(change));
}
/** In the order of the text (contract/commands.md, annotations_list). */
export const inOrder = (
  { anchor: a, id: x }: Annotation,
  { anchor: b, id: y }: Annotation,
): number =>
  a.sectionIndex - b.sectionIndex ||
  a.startChar - b.startChar ||
  a.endChar - b.endChar ||
  Number(x) - Number(y);

const add = async (args: AnnotationAddArgs, was?: string): Promise<Annotation> => {
  const row = await annotationAdd(args);
  tell({ kind: 'put', row, ...(was ? { was } : {}) });
  return row;
};

export const noteStore = {
  subscribe(fn: (change: NoteChange) => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  /** One book, or every book (null). It waits for writes that are under way. */
  list: (bookId: string | null): Promise<AnnotationsListResult> =>
    enqueue(async () => {
      const result = await annotationsList(bookId);
      for (const row of result.annotations) rows.set(row.id, row);
      lastColor ??=
        result.annotations.reduce<Annotation | null>(
          (a, b) => (a && a.createdAt > b.createdAt ? a : b),
          null,
        )?.color ?? null;
      return result;
    }),
  color: (): AnnotationColor => lastColor ?? 'amber',
  add: (args: AnnotationAddArgs): Promise<Annotation> => {
    lastColor = args.color;
    return enqueue(() => add(args));
  },
  update: (id: string, patch: AnnotationPatch): Promise<Annotation> => {
    if (patch.color) lastColor = patch.color;
    return enqueue(async () => {
      const write = async (row: Annotation) => {
        const changed = await annotationUpdate(row, patch);
        tell({ kind: 'put', row: changed });
        return changed;
      };
      const mine = rows.get(id);
      if (!mine) throw { code: 'ANNOTATION_NOT_FOUND', message: 'Not known here', details: { id } };
      try {
        return await write(mine);
      } catch (error) {
        const now =
          isAppError(error) && error.code === 'ANNOTATION_CHANGED'
            ? (error.details as { annotation?: Annotation } | undefined)?.annotation
            : undefined;
        if (!now) throw error;
        tell({ kind: 'put', row: now });
        // Somebody else's words are never written over: the caller asks again if it means to.
        if ('note' in patch && now.note !== mine.note) throw error;
        return write(now);
      }
    });
  },
  remove: (row: Annotation): Promise<void> =>
    enqueue(async () => {
      try {
        await annotationRemove(row.id);
      } catch (error) {
        if (!isAppError(error) || error.code !== 'ANNOTATION_NOT_FOUND') throw error; // gone is gone
      }
      tell({ kind: 'gone', row });
    }),
  /** Undo of a removal: the same highlight, with the day it was made. */
  restore: ({
    id,
    bookId,
    anchor,
    quote,
    prefix,
    suffix,
    color,
    note,
    createdAt,
  }: Annotation): Promise<Annotation> =>
    enqueue(() => add({ bookId, anchor, quote, prefix, suffix, color, note, createdAt }, id)),
  /** Once the writes so far are done. */
  settled: (): Promise<void> => enqueue(async () => undefined),
  /** Tests. */
  reset: (): void => {
    rows.clear();
    listeners.clear();
    lastColor = null;
  },
};

export const failed = (what: string, id: string) => (error: unknown) => {
  console.warn('[notes]', error);
  toast.error(what, { id });
};

/** Removes a highlight with its note, and offers it back for as long as the message is there. */
export async function removeWithUndo(row: Annotation): Promise<void> {
  const what = row.note ? 'Highlight and note' : 'Highlight';
  try {
    await noteStore.remove(row);
  } catch (error) {
    return failed(
      `The ${row.note ? 'note' : 'highlight'} could not be removed.`,
      'note-remove',
    )(error);
  }
  toast(`${what} removed`, {
    id: `note-removed-${row.id}`,
    action: {
      label: 'Undo',
      onClick: () =>
        void noteStore.restore(row).catch(failed(`${what} could not be restored.`, 'note-undo')),
    },
  });
}
