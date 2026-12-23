import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ellipsis } from 'lucide-react';
import type { AnnotatedBook, Annotation } from '@contract/types';
import { copyNotes, exportNotes } from '../features/notes/exportNotes';
import { NoteCard } from '../features/notes/NoteCard';
import { noteEditor } from '../features/notes/noteEditor';
import { NoteFilterBar, NoteList, type NoteGroup } from '../features/notes/NoteList';
import { inOrder, noteStore, removeWithUndo } from '../features/notes/noteStore';
import {
  countRows,
  filterNotes,
  isFiltered,
  NO_FILTER,
} from '../features/notes/noteText';
import list from '../features/notes/notes.module.css';
import { errorCopy } from '../ipc/errorCopy';
import { useSlowOpening } from '../features/library/useSlowOpening';
import { openBookFrom, useScreenKeys, type NotesPlace } from '../state/navigation';
import { BackButton } from '../ui/BackButton';
import { Button } from '../ui/kit';
import { enterList } from '../ui/listKeys';
import { Menu } from '../ui/Menu';
import { returnFocus } from '../ui/returnFocus';
import { TitleBar } from '../ui/TitleBar';
import { useKeepFocus } from '../ui/useKeepFocus';
import styles from './NotesScreen.module.css';

const focusPage = () =>
  document.querySelector<HTMLElement>('[data-notes-page]')?.focus({ preventScroll: true });

/** Highlights and notes of all books, or of the one it was opened for. */
export function NotesScreen({
  bookId,
  kept,
}: {
  /** null: all books. */
  bookId: string | null;
  /** How it was when a book was opened from it. */
  kept?: NotesPlace;
}) {
  const [scope, setScope] = useState(kept ? kept.scope : bookId);
  const [filter, setFilter] = useState(kept?.filter ?? NO_FILTER);
  const [books, setBooks] = useState<AnnotatedBook[] | null>(null);
  const [rows, setRows] = useState<Annotation[]>([]);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const page = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const opening = useSlowOpening();
  useScreenKeys({
    escape: () => {
      if (filter.text) setFilter({ ...filter, text: '' });
      return !!filter.text;
    },
    search: () => {
      field.current?.focus();
      field.current?.select();
    },
    leave: () => {
      const free = noteEditor.close();
      if (!free) noteEditor.focus(); // it asks about what was typed
      return free;
    },
  });
  useKeepFocus(() => scroller.current ?? page.current);
  useEffect(() => {
    if (!scroller.current) focusPage();
    return () => {
      void noteEditor.leave();
      returnFocus();
    };
  }, []);
  useEffect(() => {
    let disposed = false;
    const stop = noteStore.subscribe((changes) =>
      setRows((now) => {
        const next = new Map(now.map((row) => [row.id, row]));
        for (const { kind, row } of changes)
          if (kind === 'gone') next.delete(row.id);
          else next.set(row.id, row);
        return [...next.values()];
      }),
    );
    void noteStore.list(null).then(
      (result) => {
        if (disposed) return;
        setBooks(result.books);
        setRows(result.annotations);
      },
      (e: unknown) => {
        console.warn('[notes] all', e);
        if (!disposed) setError(errorCopy(e));
      },
    );
    return () => {
      disposed = true;
      stop();
    };
  }, [attempt]);

  const shown = useMemo(() => {
    const found = filterNotes(scope ? rows.filter((r) => r.bookId === scope) : rows, filter);
    const byBook = new Map<string, Annotation[]>();
    for (const row of found) byBook.set(row.bookId, [...(byBook.get(row.bookId) ?? []), row]);
    return (books ?? []).flatMap((book) => {
      const own = byBook.get(book.bookId);
      return own ? [{ book, rows: own.sort(inOrder) }] : [];
    });
  }, [rows, books, filter, scope]);
  const groups = useMemo(
    () =>
      shown.flatMap(({ book, rows: own }) => {
        const parts: (NoteGroup & { rows: Annotation[] })[] = [];
        for (const row of own) {
          const title = row.anchor.chapterTitle ?? 'Before the first chapter';
          const last = parts.at(-1);
          if (last?.title === title) last.rows.push(row);
          else
            parts.push({
              key: row.id,
              title,
              rows: [row],
              head: last ? undefined : (
                <div className={styles.book}>
                  <h2 className={styles.bookTitle}>{book.title}</h2>
                  <p className={styles.bookLine}>
                    {[book.author, countRows(own)].filter(Boolean).join(' · ')}
                  </p>
                </div>
              ),
            });
        }
        return parts;
      }),
    [shown],
  );
  const total = scope ? rows.filter((r) => r.bookId === scope).length : rows.length;
  const count = shown.reduce((n, b) => n + b.rows.length, 0);
  const narrowed = isFiltered(filter);
  const these = narrowed ? ` these ${count.toLocaleString()}` : '';
  const retry = useCallback(() => {
    focusPage(); // the button goes with the message
    setError('');
    setAttempt((n) => n + 1);
  }, []);
  const showAll = () => setScope(null);
  const toField = useCallback(() => (field.current ? field.current.focus() : focusPage()), []);
  const scopeTitle = books?.find((b) => b.bookId === scope)?.title;

  return (
    <div className={styles.screen}>
      <TitleBar
        title={
          <h1 id="notes-title" className={styles.title}>
            Highlights and notes
          </h1>
        }
        leading={<BackButton />}
      />
      <main
        ref={page}
        tabIndex={books && total ? undefined : -1} // else the list has the keyboard
        className={styles.page}
        aria-labelledby="notes-title"
        data-notes-page
      >
        {error ? (
          <div className={styles.message} role="alert">
            <p className={styles.messageTitle}>Your highlights could not be read</p>
            <p>{error}</p>
            <Button onClick={retry}>Try again</Button>
          </div>
        ) : !books ? (
          <div className={styles.message}>
            <p className={styles.loading} role="status">
              Loading highlights and notes…
            </p>
          </div>
        ) : !total ? (
          <div className={styles.message}>
            <p className={styles.messageTitle}>
              {scope ? 'No highlights in this book yet' : 'No highlights yet'}
            </p>
            <p>
              Select text while you read and choose a colour. You can write a note to it as well.
            </p>
            {scope && rows.length > 0 && <Button onClick={showAll}>Show all books</Button>}
          </div>
        ) : (
          <>
            <div className={styles.tools}>
              <NoteFilterBar
                filter={filter}
                onChange={setFilter}
                field={field}
                onDown={() => enterList(scroller.current)}
              >
                <span className={list.count} role="status">
                  {narrowed ? `${count.toLocaleString()} of ${total.toLocaleString()}` : ''}
                </span>
                {count > 0 && (
                  <Menu
                    trigger={
                      <button
                        type="button"
                        className={list.icon}
                        aria-label="Export and copy"
                        title="Export and copy"
                      >
                        <Ellipsis size={16} strokeWidth={1.5} aria-hidden />
                      </button>
                    }
                    items={[
                      {
                        label: `Export${these} as Markdown…`,
                        onSelect: () => void exportNotes(shown),
                      },
                      {
                        label: narrowed ? `Copy${these}` : 'Copy all',
                        onSelect: () => void copyNotes(shown),
                      },
                    ]}
                  />
                )}
              </NoteFilterBar>
              {scope && (
                <p className={styles.scope}>
                  <span>Only {scopeTitle}</span>
                  <Button variant="ghost" onClick={showAll}>
                    Show all books
                  </Button>
                </p>
              )}
            </div>
            <NoteList
              className={styles.list}
              groups={groups}
              current={kept?.row ?? null}
              home={scroller}
              top={kept?.filter === filter && kept.scope === scope ? kept.top : 0}
              of={JSON.stringify([scope, filter])}
              opening={opening?.noteId}
              onLeaveUp={toField}
              onOpen={(row) => {
                const now = { scope, filter, row: row.id, top: scroller.current?.scrollTop ?? 0 };
                openBookFrom({ kind: 'notes', bookId, kept: now }, row.bookId, row.id);
              }}
              onEdit={(row, from) =>
                void noteEditor.open({ row }, [from.closest('li')!.getBoundingClientRect()])
              }
              onRemove={(row) => void removeWithUndo(row)}
            >
              {!count && (
                <div className={list.empty}>
                  <p className={list.emptyTitle}>Nothing found</p>
                  <p>No highlight or note matches.</p>
                  <Button
                    onClick={() => {
                      setFilter(NO_FILTER);
                      toField();
                    }}
                  >
                    Show all
                  </Button>
                </div>
              )}
            </NoteList>
          </>
        )}
      </main>
      <NoteCard focusHome={() => page.current} />
    </div>
  );
}
