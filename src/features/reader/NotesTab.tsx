import { useMemo, useRef, useSyncExternalStore } from 'react';
import { Ellipsis } from 'lucide-react';
import type { Annotation } from '@contract/types';
import { Button } from '../../ui/Button';
import { enterList } from '../../ui/listKeys';
import { Menu } from '../../ui/Menu';
import { useShortcut } from '../../ui/useShortcut';
import { copyNotes, exportNotes } from '../notes/exportNotes';
import { NoteFilterBar, NoteList, type NoteGroup } from '../notes/NoteList';
import { countNotes, filterNotes, isFiltered, NO_FILTER } from '../notes/noteText';
import styles from '../notes/notes.module.css';
import type { ReaderSession } from './session/ReaderSession';

/** By chapter, in the order of the text; what has no place in it, or none yet, comes last. */
function groupsOf(
  rows: readonly Annotation[],
  lost: ReadonlySet<string>,
  unsure: ReadonlySet<string>,
  unread: ReadonlySet<string>,
): NoteGroup[] {
  const groups: (NoteGroup & { rows: Annotation[] })[] = [];
  for (const row of rows) {
    if (lost.has(row.id) || unread.has(row.id)) continue;
    const title = row.anchor.chapterTitle ?? 'Before the first chapter';
    const last = groups.at(-1);
    if (last?.title === title) last.rows.push(row);
    else groups.push({ key: row.id, title, rows: [row] });
  }
  const waiting = rows.filter((r) => unread.has(r.id));
  if (waiting.length)
    groups.push({
      key: 'unread',
      title: 'Not found yet',
      hint: 'Part of the book could not be read, and these passages may be in it. Folio will look again. Choose one to look now.',
      rows: waiting,
    });
  const doubtful = rows.filter((r) => lost.has(r.id) && unsure.has(r.id));
  if (doubtful.length)
    groups.push({
      key: 'unsure',
      title: 'No certain place in the text now',
      hint: 'The same words are also in other places, and it is not certain which of them you marked. They return to their places when the chapters are divided as before.',
      lost: true,
      rows: doubtful,
    });
  const away = rows.filter((r) => lost.has(r.id) && !unsure.has(r.id));
  if (away.length)
    groups.push({
      key: 'lost',
      title: 'Can’t be placed in the text now',
      hint: 'These words are not in the text as it is now. They return to their places when they are found again.',
      lost: true,
      rows: away,
    });
  return groups;
}

/** The sidebar's Notes tab. */
export function NotesTab({ session }: { session: ReaderSession }) {
  const { status, rows, lost, unsure, unread, filter, opened } = useSyncExternalStore(
    session.notes.subscribe,
    session.notes.getState,
  );
  const field = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const highlightKey = useShortcut('annotation.highlight');
  const found = useMemo(() => filterNotes(rows, filter), [rows, filter]);
  const groups = useMemo(
    () => groupsOf(found, lost, unsure, unread),
    [found, lost, unsure, unread],
  );
  const { setFilter } = session.notes;

  if (status === 'error')
    return (
      <div className={styles.empty} role="alert">
        <p className={styles.emptyTitle}>Your highlights could not be read</p>
        <p>They have not been changed.</p>
        <Button onClick={() => void session.notes.load()}>Try again</Button>
      </div>
    );
  if (status === 'loading') return null;
  const narrowed = isFiltered(filter);
  const book = { book: session.credits(), rows: found };
  const these = narrowed ? ` these ${found.length.toLocaleString()}` : '';
  return (
    <section ref={panel} className={styles.panel} aria-label="Highlights and notes">
      {rows.length > 0 && (
        <NoteFilterBar
          filter={filter}
          onChange={setFilter}
          field={field}
          onDown={() => enterList(panel.current)}
          onEscape={() => session.panels.close(true)}
        >
          <span className={styles.count} role="status">
            {narrowed
              ? `${found.length.toLocaleString()} of ${rows.length.toLocaleString()}`
              : countNotes(rows.length, 0)}
          </span>
          {found.length > 0 && (
            <Menu
              tooltip={{ label: 'Export and copy' }}
              trigger={
                <button
                  type="button"
                  className={styles.icon}
                  aria-label="Export and copy"
                >
                  <Ellipsis size={16} strokeWidth={1.5} aria-hidden />
                </button>
              }
              items={[
                { label: `Export${these} as Markdown…`, onSelect: () => void exportNotes([book]) },
                {
                  label: narrowed ? `Copy${these}` : 'Copy all',
                  onSelect: () => void copyNotes([book]),
                },
              ]}
            />
          )}
        </NoteFilterBar>
      )}
      <NoteList
        className={styles.list}
        groups={groups}
        of={JSON.stringify(filter)}
        current={opened}
        onLeaveUp={() => (field.current ?? document.getElementById('toc-tab-notes'))?.focus()}
        onOpen={(row) => session.openNote(row.id)}
        onEdit={(row, from) => {
          const box = from.closest('li')!.getBoundingClientRect();
          void session.notes.edit(row.id, [box]);
        }}
        onRemove={(row) => void session.notes.remove(row.id)}
      >
        {!rows.length && (
          <div className={styles.empty}>
            <p className={styles.emptyTitle}>No highlights yet</p>
            <p>
              Select text in the book and choose a colour
              {highlightKey ? `, or press ${highlightKey}` : ''}. Notes are kept with highlights.
            </p>
          </div>
        )}
        {rows.length > 0 && !found.length && (
          <div className={styles.empty}>
            <p className={styles.emptyTitle}>Nothing found</p>
            <p>No highlight or note matches.</p>
            <Button onClick={() => setFilter(NO_FILTER)}>Show all</Button>
          </div>
        )}
      </NoteList>
    </section>
  );
}
