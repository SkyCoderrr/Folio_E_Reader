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
/** The highlight a removed one lives on as, by its old id: Undo or a save made it again. */
const became = new Map<string, string>();
const livesOn = (was: string, id: string): void => {
  if (was !== id) became.set(was, id);
};
/** What one step of the queue changed, all at once. */
type Listener = (changes: readonly NoteChange[]) => void;
const listeners = new Set<Listener>();
let queue: Promise<unknown> = Promise.resolve();
/** Writes that are asked for and not done. */
let writes = 0;
/** The colour used last: the one a new highlight gets. Until one is used, that of the newest one. */
let lastColor: AnnotationColor | null = null;
/** So often there is news of a long row of writes. */
const NEWS_MS = 250;

/** After every write before it, whether that worked or not. */
function enqueue<T>(write: () => Promise<T>): Promise<T> {
  const run = queue.then(write);
  queue = run.catch(() => undefined);
  return run;
}
function enqueueWrite<T>(write: () => Promise<T>): Promise<T> {
  writes++;
  return enqueue(async () => {
    try {
      return await write();
    } finally {
      writes--;
    }
  });
}
const publish = (changes: readonly NoteChange[]): void => {
  if (changes.length) listeners.forEach((fn) => fn(changes));
};
/** The news of a long row of writes (moveAll), until they are told together. */
let held: NoteChange[] | null = null;
function tell(change: NoteChange): void {
  if (change.kind === 'put') {
    rows.set(change.row.id, change.row);
    if (change.was !== undefined) livesOn(change.was, change.row.id);
  } else rows.delete(change.row.id);
  if (held) held.push(change);
  else publish([change]);
}
/** The highlight as it is now, also when it was removed and made again: it has another id then. */
function current(id: string): Annotation | undefined {
  for (let at: string | undefined = id; at !== undefined; at = became.get(at)) {
    const row = rows.get(at);
    if (row) return row;
  }
  return undefined;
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

/** The highlight that is on the same passage already, `but` for one. */
const thereIs = (
  { bookId, quote, anchor }: AnnotationAddArgs,
  but?: Annotation,
): Annotation | undefined =>
  [...rows.values()].find(
    (r) => r !== but && r.bookId === bookId && r.quote === quote && samePlace(r.anchor, anchor),
  );

/** The note has the other one in it already, as paragraphs of its own. */
const has = (note: string, other: string) => `\n\n${note}\n\n`.includes(`\n\n${other}\n\n`);
/** Two notes in one place: neither takes the place of the other, and none is there twice. */
export const bothNotes = (first: string | null, second: string | null): string | null => {
  if (!first || !second) return first || second;
  return has(first, second) ? first : has(second, first) ? second : `${first}\n\n${second}`;
};
/** What came to a note since it was `from`: what Undo brought back, or all of it if it is another. */
export const cameSince = (from: string | null, now: string | null): string | null => {
  if (!now || now === from) return null;
  if (from && now.endsWith(`\n\n${from}`)) return now.slice(0, -from.length - 2);
  if (from && now.startsWith(`${from}\n\n`)) return now.slice(from.length + 2);
  return now;
};

const add = async (args: AnnotationAddArgs, was?: string): Promise<Annotation> => {
  const row = await annotationAdd(args);
  tell({ kind: 'put', row, ...(was ? { was } : {}) });
  return row;
};
/** Both are looked at when the turn of the write has come. */
interface Turn {
  /** If it says no, nothing is written. */
  when?: (row: Annotation) => boolean;
  /** The note that the new one was made from. What came to it since is kept beside the new one. */
  from?: string | null;
}
const change = async (
  id: string,
  patch: AnnotationPatch,
  { when = () => true, from }: Turn = {},
): Promise<Annotation> => {
  const write = async (row: Annotation) => {
    if (!when(row)) return row;
    const note =
      patch.note === undefined || from === undefined
        ? patch.note
        : bothNotes(cameSince(from, row.note), patch.note);
    const changed = await annotationUpdate(row, note === undefined ? patch : { ...patch, note });
    tell({ kind: 'put', row: changed });
    return changed;
  };
  const mine = current(id);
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

const bring = async (row: Annotation): Promise<Annotation> => {
  // It is back already: brought before, or saved again from the editor, which had its note.
  const back = current(row.id);
  if (back && (back.note || !row.note)) return back;
  // Highlighted again in the meantime: one mark on a passage is enough, but its note comes back too.
  const there = back ?? thereIs(row);
  const note = there ? bothNotes(row.note, there.note) : null;
  if (!there || (note && note.length > NOTE_MAX)) return add(argsOf(row), row.id);
  const now = note === there.note ? there : await change(there.id, { note });
  livesOn(row.id, now.id);
  return now;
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
  subscribe(fn: Listener): () => void {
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
  get: current,
  color: (): AnnotationColor => lastColor ?? 'amber',
  /**
   * Asked for twice before the first is written, a highlight is made once. `again`: the removed one
   * that it is made from, as it was then; its Undo has nothing more to bring back after this.
   */
  add: (args: AnnotationAddArgs, again?: Pick<Annotation, 'id' | 'note'>): Promise<Annotation> => {
    lastColor = args.color;
    return enqueueWrite(async () => {
      const there = (again && current(again.id)) ?? thereIs(args);
      if (!there) return add(args, again?.id);
      const { color } = args;
      const note = bothNotes(again ? cameSince(again.note, there.note) : there.note, args.note);
      if (note && note.length > NOTE_MAX) return add(args, again?.id);
      const patch = {
        ...(color !== there.color && { color }),
        ...(note !== there.note && { note }),
      };
      const now = Object.keys(patch).length ? await change(there.id, patch) : there;
      if (again) livesOn(again.id, now.id);
      return now;
    });
  },
  update: (id: string, patch: AnnotationPatch, turn?: Turn): Promise<Annotation> => {
    if (patch.color) lastColor = patch.color;
    return enqueueWrite(() => change(id, patch, turn));
  },
  /**
   * New places for many highlights at once: a book can have thousands, and everyone who shows them
   * would draw all of them again for each. Written in one go, with news of them now and then.
   * `when` as in update. Returns the ids of those that could not be written.
   */
  moveAll: (
    moves: readonly { id: string; anchor: AnnotationAnchor }[],
    when: (row: Annotation) => boolean,
  ): Promise<ReadonlySet<string>> =>
    enqueue(async () => {
      const failed = new Set<string>();
      const tellHeld = () => {
        const news = held ?? [];
        held = [];
        publish(news);
      };
      let told = performance.now();
      held = [];
      try {
        for (const { id, anchor } of moves) {
          try {
            await change(id, { anchor }, { when });
          } catch (error) {
            console.warn('[notes] place', error);
            failed.add(id);
          }
          if (performance.now() - told < NEWS_MS) continue;
          tellHeld();
          await new Promise((r) => setTimeout(r)); // the reader comes first
          told = performance.now();
        }
      } finally {
        tellHeld();
        held = null;
      }
      return failed;
    }),
  /** What was removed. */
  remove: (row: Annotation): Promise<Annotation> => enqueueWrite(() => take(row)),
  /** Undo of a removal: the same highlight, with the day it was made. */
  restore: (row: Annotation): Promise<Annotation> => enqueueWrite(() => bring(row)),
  /** One highlight in place of others that it runs over. It works out as a whole, or not at all. */
  join: (args: AnnotationAddArgs, over: readonly Annotation[]): Promise<Joined> => {
    lastColor = args.color;
    return enqueueWrite(async () => {
      const gone: Annotation[] = [];
      let { note } = args;
      for (const old of over) {
        const now = current(old.id);
        if (!now || gone.includes(now)) continue;
        gone.push(now);
        // Written on it since: `args` knows nothing of it.
        note = bothNotes(note, cameSince(old.note, now.note));
      }
      const [row] = await replace([{ ...args, note }], gone);
      tell({ kind: 'put', row: row! });
      for (const old of gone) tell({ kind: 'gone', row: old });
      return { row: row!, gone };
    });
  },
  /** Undo of that, in one write. False when the note was changed since: it would be lost. */
  part: ({ row, gone }: Joined): Promise<boolean> =>
    enqueueWrite(async () => {
      const now = current(row.id);
      if (now && now.note !== row.note) return false;
      const made: { args: AnnotationAddArgs; was: string }[] = [];
      /** Highlighted again in the meantime: one mark is enough there too. With the note it gets. */
      const again = new Map<Annotation, string | null>();
      for (const old of gone) {
        const there = thereIs(old, now);
        const note = there ? bothNotes(old.note, again.get(there) ?? there.note) : null;
        if (there && (note ?? '').length <= NOTE_MAX) again.set(there, note);
        else made.push({ args: argsOf(old), was: old.id });
      }
      const olds = now ? [now] : [];
      for (const [there, note] of again) {
        if (note === there.note) continue;
        olds.push(there);
        made.push({ args: { ...argsOf(there), note }, was: there.id });
      }
      if (made.length) {
        const back = await replace(
          made.map(({ args }) => args),
          olds,
        );
        for (const old of olds) tell({ kind: 'gone', row: old });
        back.forEach((one, i) => tell({ kind: 'put', row: one, was: made[i]!.was }));
      } else if (now) await take(now);
      return true;
    }),
  /** Once the writes so far are done. */
  settled: (): Promise<void> => enqueue(async () => undefined),
  writing: (): boolean => writes > 0,
  /** Removed highlights that were asked back and are not there: nothing else has them. */
  undone: (): string[] => [...asked].map(({ id }) => id).filter((id) => !current(id)),
  undoAgain: (): void => [...asked].forEach(({ run }) => run()),
  /** Tests. */
  reset: (): void => {
    rows.clear();
    became.clear();
    asked.clear();
    listeners.clear();
    lastColor = null;
  },
};

export const failed = (what: string, id: string) => (error: unknown) => {
  console.warn('[notes]', error);
  toast.error(what, { id });
};

/** An Undo that was asked for and is not done. */
interface Asked {
  /** The highlight it is about. */
  id: string;
  /** The message that offers another try; null while it is being written. */
  shown: string | null;
  run: () => void;
}
const asked = new Set<Asked>();
let tries = 0;
/** Undo. What it brings back is nowhere else, so when it fails it can be tried again, and again. */
const undo = (id: string, what: string, work: () => Promise<unknown>) => {
  const one: Asked = { id, shown: null, run: () => run() };
  const run = (): void => {
    if (asked.has(one) && one.shown === null) return; // a double click
    const last = one.shown;
    one.shown = null;
    if (last !== null) toast.dismiss(last);
    asked.add(one);
    void work().then(
      () => asked.delete(one),
      (error: unknown) => {
        console.warn('[notes]', error);
        // Another id for each try: Sonner takes a clicked message away a moment later, by its id.
        const shown = `note-undo-${++tries}`;
        one.shown = shown;
        toast.error(what, {
          id: shown,
          duration: Infinity,
          closeButton: true,
          action: { label: 'Try again', onClick: run },
          // Closed by the reader: it is not wanted back.
          onDismiss: () => void (one.shown === shown && asked.delete(one)),
        });
      },
    );
  };
  return run;
};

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
