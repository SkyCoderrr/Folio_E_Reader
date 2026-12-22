/**
 * Every write of highlights and notes, one after the other, and the news of it for whoever shows them:
 * the open book and the Notes screen. A change is always made from the row the last write returned
 * (contract/commands.md: a change made from an older one is refused, never merged).
 */
import type {
  Annotation,
  AnnotationAddArgs,
  AnnotationAnchor,
  AnnotationColor,
  AnnotationPatch,
  AnnotationsListResult,
} from '@contract/types';
import { toast } from 'sonner';
import {
  annotationAdd,
  annotationRemove,
  annotationsList,
  annotationsReplace,
  annotationUpdate,
  isAppError,
} from '../../ipc/commands';
import { NOTE_MAX } from '../../ipc/annotationLimits';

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

/** The anchors are the same place: a row that was written has another object for it. */
export const samePlace = (a: AnnotationAnchor, b: AnnotationAnchor): boolean =>
  a.sectionIndex === b.sectionIndex && a.startChar === b.startChar && a.endChar === b.endChar;

/** The highlight that is on the same passage already. */
const thereIs = ({ bookId, quote, anchor }: AnnotationAddArgs): Annotation | undefined =>
  [...rows.values()].find(
    (r) => r.bookId === bookId && r.quote === quote && samePlace(r.anchor, anchor),
  );

const add = async (args: AnnotationAddArgs, was?: string): Promise<Annotation> => {
  const row = await annotationAdd(args);
  tell({ kind: 'put', row, ...(was ? { was } : {}) });
  return row;
};
const change = async (
  id: string,
  patch: AnnotationPatch,
  when: (row: Annotation) => boolean = () => true,
): Promise<Annotation> => {
  const write = async (row: Annotation) => {
    if (!when(row)) return row;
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
};
/** The removed highlight as it was in the end, with what was still being written when it was asked for. */
const take = async (row: Annotation): Promise<Annotation> => {
  const last = rows.get(row.id) ?? row;
  try {
    await annotationRemove(row.id);
  } catch (error) {
    if (!isAppError(error) || error.code !== 'ANNOTATION_NOT_FOUND') throw error; // gone is gone
  }
  tell({ kind: 'gone', row: last });
  return last;
};
/** What makes it again, with the day it was made. */
const argsOf = (row: Annotation): AnnotationAddArgs => {
  const { bookId, anchor, quote, prefix, suffix, color, note, createdAt } = row;
  return { bookId, anchor, quote, prefix, suffix, color, note, createdAt };
};
/** Two notes in one place: neither takes the place of the other. */
export const bothNotes = (first: string | null, second: string | null): string | null =>
  first && second && first !== second ? `${first}\n\n${second}` : first || second;

const bring = async (row: Annotation): Promise<Annotation> => {
  // Highlighted again in the meantime: one mark on a passage is enough, but its note comes back too.
  const there = thereIs(row);
  const note = there ? bothNotes(row.note, there.note) : null;
  if (!there || (note && note.length > NOTE_MAX)) return add(argsOf(row), row.id);
  return note === there.note ? there : change(there.id, { note });
};
/** Some highlights in place of others: all of it is written, or nothing. */
const replace = async (
  args: AnnotationAddArgs[],
  olds: readonly Annotation[],
): Promise<Annotation[]> => {
  try {
    return await annotationsReplace(args, olds);
  } catch (error) {
    // Another try starts from what there is.
    if (isAppError(error)) {
      const { annotation, id } = (error.details ?? {}) as { annotation?: Annotation; id?: string };
      const gone = error.code === 'ANNOTATION_NOT_FOUND' && id ? rows.get(id) : undefined;
      if (error.code === 'ANNOTATION_CHANGED' && annotation) tell({ kind: 'put', row: annotation });
      if (gone) tell({ kind: 'gone', row: gone });
    }
    throw error;
  }
};

/** Highlights that were made into one, and what they were. */
export interface Joined {
  row: Annotation;
  gone: Annotation[];
}

export const noteStore = {
  subscribe(fn: (change: NoteChange) => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  /** One book, or every book (null). It waits for writes that are under way. */
  list: (bookId: string | null): Promise<AnnotationsListResult> =>
    enqueue(async () => {
      const result = await annotationsList(bookId);
      // What went with a book that was removed is not remembered: the book may have been added again.
      for (const row of rows.values())
        if (bookId === null || row.bookId === bookId) rows.delete(row.id);
      for (const row of result.annotations) rows.set(row.id, row);
      lastColor ??=
        result.annotations.reduce<Annotation | null>(
          (a, b) => (a && a.createdAt > b.createdAt ? a : b),
          null,
        )?.color ?? null;
      return result;
    }),
  /** As it was last written; it may be newer than what a screen or an open editor has. */
  get: (id: string): Annotation | undefined => rows.get(id),
  color: (): AnnotationColor => lastColor ?? 'amber',
  /** Asked for twice before the first is written, a highlight is made once. */
  add: (args: AnnotationAddArgs): Promise<Annotation> => {
    lastColor = args.color;
    return enqueue(async () => {
      const there = thereIs(args);
      if (!there) return add(args);
      const { color } = args;
      const note = bothNotes(there.note, args.note);
      if (note && note.length > NOTE_MAX) return add(args);
      const patch = {
        ...(color !== there.color && { color }),
        ...(note !== there.note && { note }),
      };
      return Object.keys(patch).length ? change(there.id, patch) : there;
    });
  },
  /** `when`: looked at when its turn has come. If it says no, nothing is written. */
  update: (
    id: string,
    patch: AnnotationPatch,
    when?: (row: Annotation) => boolean,
  ): Promise<Annotation> => {
    if (patch.color) lastColor = patch.color;
    return enqueue(() => change(id, patch, when));
  },
  /** What was removed. */
  remove: (row: Annotation): Promise<Annotation> => enqueue(() => take(row)),
  /** Undo of a removal: the same highlight, with the day it was made. */
  restore: (row: Annotation): Promise<Annotation> => enqueue(() => bring(row)),
  /** One highlight in place of others that it runs over. It works out as a whole, or not at all. */
  join: (args: AnnotationAddArgs, over: readonly Annotation[]): Promise<Joined> => {
    lastColor = args.color;
    return enqueue(async () => {
      const gone: Annotation[] = [];
      let { note } = args;
      for (const old of over) {
        const now = rows.get(old.id);
        if (!now) continue;
        gone.push(now);
        // Written on it since: `args` knows nothing of it.
        if (now.note !== old.note) note = bothNotes(note, now.note);
      }
      const [row] = await replace([{ ...args, note }], gone);
      tell({ kind: 'put', row: row! });
      for (const old of gone) tell({ kind: 'gone', row: old });
      return { row: row!, gone };
    });
  },
  /** Undo of that. False when the note was changed since: it would be lost. */
  part: ({ row, gone }: Joined): Promise<boolean> =>
    enqueue(async () => {
      const now = rows.get(row.id);
      if (now && now.note !== row.note) return false;
      const other = (old: Annotation) => {
        const there = thereIs(old);
        return there && there.id !== row.id;
      };
      for (const old of gone.filter(other)) await bring(old);
      const back = gone.filter((old) => !other(old));
      if (back.length) {
        const made = await replace(back.map(argsOf), now ? [now] : []);
        made.forEach((one, i) => tell({ kind: 'put', row: one, was: back[i]!.id }));
        if (now) tell({ kind: 'gone', row: now });
      } else if (now) await take(now);
      return true;
    }),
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

/** Undo. What it brings back is nowhere else, so when it fails it can be tried again. */
const undo = (id: string, what: string, work: () => Promise<unknown>) => (): void =>
  void work().catch((error: unknown) => {
    console.warn('[notes]', error);
    toast.error(what, {
      id: `note-undo-${id}`,
      duration: Infinity,
      closeButton: true,
      action: { label: 'Try again', onClick: undo(id, what, work) },
    });
  });

/** Removes a highlight with its note, and offers it back for as long as the message is there. */
export async function removeWithUndo(row: Annotation): Promise<void> {
  let gone: Annotation;
  try {
    gone = await noteStore.remove(row);
  } catch (error) {
    return failed(
      `The ${row.note ? 'note' : 'highlight'} could not be removed.`,
      'note-remove',
    )(error);
  }
  const what = gone.note ? 'Highlight and note' : 'Highlight';
  toast(`${what} removed`, {
    id: `note-removed-${row.id}`,
    action: {
      label: 'Undo',
      onClick: undo(gone.id, `${what} could not be restored.`, () => noteStore.restore(gone)),
    },
  });
}

/** Says that highlights were made into one, and offers to take them apart again. */
export function tellJoined(joined: Joined): void {
  if (!joined.gone.length) return;
  toast(joined.gone.length === 1 ? 'Joined with the highlight there' : 'Highlights joined', {
    id: `note-joined-${joined.row.id}`,
    action: {
      label: 'Undo',
      onClick: undo(joined.row.id, 'The highlights could not be taken apart.', async () => {
        if (!(await noteStore.part(joined)))
          toast('The note was changed since, so the highlights stay joined.', { id: 'note-undo' });
      }),
    },
  });
}
