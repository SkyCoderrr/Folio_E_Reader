/** Highlights and notes as src-tauri/src/db/annotations.rs keeps them, for both browser backends. */
import { ANNOTATION_COLORS } from '@contract/types';
import type {
  Annotation,
  AnnotationAddArgs,
  AnnotationAnchor,
  AnnotationCount,
  AnnotationVersion,
  AnnotationsListResult,
  AppError,
  BookRecord,
} from '@contract/types';
import { CONTEXT_MAX, NOTE_MAX, QUOTE_MAX } from '../annotationLimits';

type Books = () => readonly Pick<BookRecord, 'id' | 'title' | 'author' | 'lastOpenedAt' | 'addedAt'>[];
type Handler = (args: Record<string, unknown>) => unknown;

const reject = (code: AppError['code'], message: string, details: unknown): never => {
  throw { code, message, details } satisfies AppError;
};
const invalid = (field: string, reason: string) => reject('INVALID_ARGUMENT', reason, { field, reason });

/** An i64 argument. Tauri itself refuses anything else, with a plain string (IPC_ERROR in the UI). */
function checkI64(key: string, value: unknown): number {
  if (!Number.isInteger(value) || Math.abs(value as number) >= 2 ** 63) throw `invalid args \`${key}\`: expected i64`;
  return value as number;
}
function checkBookId(value: unknown): string {
  return /^[0-9a-f]{32}$/.test(String(value))
    ? String(value)
    : invalid('bookId', 'Expected 32 lowercase hexadecimal characters');
}
function checkRowid(value: unknown): string {
  const id = String(value);
  return /^[1-9]\d*$/.test(id) && BigInt(id) < 2n ** 63n
    ? id
    : invalid('id', 'Expected positive canonical decimal rowid');
}
const U32_MAX = 2 ** 32 - 1;
const CFI_MAX = 4096;
const BOOK_IDS_MAX = 10_000;
const REPLACE_MAX = 10_000;
const ANCHOR_KEYS = ['cfi', 'chapterTitle', 'endChar', 'progress', 'sectionIndex', 'startChar'];
function checkAnchor(value: unknown): AnnotationAnchor {
  const a = (value ?? {}) as AnnotationAnchor;
  const texts = [a.cfi, a.chapterTitle].every((t) => t === null || typeof t === 'string');
  if (Object.keys(a).sort().join() !== ANCHOR_KEYS.join() || !texts || typeof a.progress !== 'number')
    invalid('anchor', 'Invalid anchor shape');
  const whole = [a.sectionIndex, a.startChar, a.endChar].every((n) => Number.isSafeInteger(n) && n >= 0);
  if (a.sectionIndex > U32_MAX) invalid('anchor', 'Invalid anchor shape');
  if (!whole || a.endChar <= a.startChar) invalid('anchor', 'Expected startChar < endChar');
  if (!(a.progress >= 0 && a.progress <= 1)) invalid('anchor', 'Expected progress from 0 to 1');
  if (a.cfi !== null && [...a.cfi].length > CFI_MAX) invalid('anchor', 'Maximum 4096 characters of CFI');
  return a;
}
function checkColor(value: unknown): Annotation['color'] {
  return ANNOTATION_COLORS.find((c) => c === value) ?? invalid('color', 'Unknown colour');
}
function checkNote(value: unknown): string | null {
  if (value !== null && typeof value !== 'string') return invalid('note', 'Expected string or null');
  if (!value?.trim()) return null;
  return value.length > NOTE_MAX ? invalid('note', 'Too long') : value;
}

export function createAnnotationStore(books: Books, seed: readonly Annotation[] = []) {
  let rows = structuredClone([...seed]);
  let nextId = Math.max(0, ...rows.map((a) => Number(a.id))) + 1;
  const book = (id: unknown) =>
    books().find((b) => b.id === checkBookId(id)) ?? reject('BOOK_NOT_FOUND', 'Book not found', { bookId: id });
  const find = (id: string) =>
    rows.find((a) => a.id === id) ?? reject('ANNOTATION_NOT_FOUND', 'Annotation not found', { id });

  /** What annotation_add would store, not in the list yet. */
  const make = (args: AnnotationAddArgs): Annotation => {
    const { bookId, anchor, quote, prefix, suffix, color, note, createdAt } = args;
    const at = checkAnchor(anchor);
    checkBookId(bookId);
    if (!quote.trim() || quote.length > QUOTE_MAX) invalid('quote', 'Blank or too long');
    if (prefix.length > CONTEXT_MAX) invalid('prefix', 'Too long');
    if (suffix.length > CONTEXT_MAX) invalid('suffix', 'Too long');
    if (createdAt != null && !Number.isSafeInteger(createdAt)) invalid('createdAt', 'Expected a safe integer');
    const now = Date.now();
    return {
      id: '', bookId, anchor: at, quote, prefix, suffix, color: checkColor(color),
      note: checkNote(note), createdAt: createdAt ?? now, updatedAt: now,
    };
  };
  const insert = (made: Annotation): Annotation => {
    const added = { ...made, id: String(nextId++) };
    rows.push(added);
    return added;
  };
  const expect = (id: string, updatedAt: number): Annotation => {
    const old = find(id);
    return old.updatedAt === updatedAt
      ? old
      : reject('ANNOTATION_CHANGED', 'Annotation was changed since it was read', { annotation: old });
  };

  const commands = {
    annotations_list: ({ bookId }): AnnotationsListResult => {
      const shown = (bookId === null ? [...books()] : [book(bookId)])
        .filter((b) => rows.some((a) => a.bookId === b.id))
        .sort((a, b) => (b.lastOpenedAt ?? -Infinity) - (a.lastOpenedAt ?? -Infinity) || b.addedAt - a.addedAt);
      return {
        annotations: shown.flatMap((b) =>
          rows
            .filter((a) => a.bookId === b.id)
            .sort(
              ({ anchor: a, id: x }, { anchor: b, id: y }) =>
                a.sectionIndex - b.sectionIndex || a.startChar - b.startChar || a.endChar - b.endChar || +x - +y,
            ),
        ),
        books: shown.map(({ id, title, author }) => ({ bookId: id, title, author })),
      };
    },
    annotation_add: (args): Annotation => {
      const { bookId, createdAt } = args as unknown as AnnotationAddArgs;
      if (createdAt != null) checkI64('createdAt', createdAt);
      const made = make(args as unknown as AnnotationAddArgs);
      book(bookId);
      return insert(made);
    },
    annotations_replace: ({ add, remove }): Annotation[] => {
      const olds = (remove as AnnotationVersion[]).map(({ id, expectedUpdatedAt }) => ({
        id,
        at: checkI64('remove', expectedUpdatedAt),
      }));
      const news = (add as AnnotationAddArgs[]).map((args) => {
        checkAnchor(args.anchor);
        checkColor(args.color);
        if (args.note === undefined) invalid('note', 'Expected string or null');
        if (args.createdAt != null && !Number.isInteger(args.createdAt)) invalid('add', 'Expected whole times');
        return args;
      });
      if (!news.length || news.length > REPLACE_MAX) invalid('add', 'Expected 1..10000 annotations');
      if (olds.length > REPLACE_MAX) invalid('remove', 'Expected 0..10000 annotations');
      const made = news.map(make);
      const { bookId } = made[0]!;
      if (made.some((a) => a.bookId !== bookId)) invalid('add', 'Expected annotations of one book');
      olds.forEach(({ id }) => checkRowid(id));
      book(bookId);
      const before = rows;
      try {
        for (const { id, at } of olds) {
          const old = expect(id, at);
          if (old.bookId !== bookId) invalid('remove', 'Expected annotations of the same book');
          rows = rows.filter((a) => a !== old);
        }
      } catch (error) {
        rows = before; // the transaction
        throw error;
      }
      return made.map(insert);
    },
    annotation_update: ({ id, expectedUpdatedAt, patch }): Annotation => {
      const expected = checkI64('expectedUpdatedAt', expectedUpdatedAt);
      const rowid = checkRowid(id);
      const keys = Object.keys((patch ?? {}) as object);
      if (!keys.length || keys.some((k) => !['color', 'note', 'anchor'].includes(k)))
        invalid('patch', 'Expected color, note or anchor');
      const p = patch as Record<string, unknown>;
      const change: Partial<Annotation> = {
        ...('color' in p && { color: checkColor(p.color) }),
        ...('note' in p && { note: checkNote(p.note) }),
        ...('anchor' in p && { anchor: checkAnchor(p.anchor) }),
      };
      const old = expect(rowid, expected);
      const next = { ...old, ...change, updatedAt: Math.max(Date.now(), old.updatedAt + 1) };
      rows = rows.map((a) => (a === old ? next : a));
      return next;
    },
    annotation_remove: ({ id }): null => {
      const old = find(checkRowid(id));
      rows = rows.filter((a) => a !== old);
      return null;
    },
    annotations_count: ({ bookIds }): AnnotationCount[] => {
      const ids = bookIds as string[];
      if (!ids.length || ids.length > BOOK_IDS_MAX) invalid('bookIds', 'Expected 1..10000 ids');
      return [...new Set(ids.map(checkBookId))].flatMap((bookId) => {
        const own = rows.filter((a) => a.bookId === bookId);
        return own.length
          ? [{ bookId, highlights: own.length, notes: own.filter((a) => a.note !== null).length }]
          : [];
      });
    },
  } satisfies Record<string, Handler>;

  return {
    commands: commands as Record<string, Handler>,
    rows: (): readonly Annotation[] => rows,
    /** What the database does by itself when books are removed. */
    dropBooks(ids: ReadonlySet<string>) {
      rows = rows.filter((a) => !ids.has(a.bookId));
    },
  };
}
