import { useSyncExternalStore, type RefObject } from 'react';
import { MarkStrip } from '../notes/MarkStrip';
import { NoteCard } from '../notes/NoteCard';
import { copyFailed } from '../passages/passageActions';
import { copyText } from '../reader-parts/clipboard';
import { passageContext } from '../reader-parts/readerContext';
import type { ReaderParts } from '../reader-parts/useReaderParts';
import type { ReaderSession } from './session/ReaderSession';

/** What highlights put over the page: the bar at a passage, and the note that is being written. */
export function NotesLayer({
  session,
  host,
  openMenu,
  focusHome,
}: {
  session: ReaderSession;
  host: RefObject<HTMLElement | null>;
  openMenu: ReaderParts['openMenu'];
  focusHome: () => HTMLElement | null;
}) {
  const { notes } = session;
  const { strip, rows, layout } = useSyncExternalStore(notes.subscribe, notes.getState);
  const row = (strip?.id && rows.find((r) => r.id === strip.id)) || null;
  const copy = async () => {
    const marked = notes.current();
    if (!marked) return;
    const selected = strip?.id ? null : marked.doc.getSelection()?.toString().trim();
    const text = selected ?? passageContext(marked, { x: 0, y: 0 }).context.selection;
    notes.closeStrip();
    if (!(await copyText(text))) copyFailed();
  };
  return (
    <>
      {strip && (
        <MarkStrip
          key={strip.stamp}
          strip={strip}
          row={row}
          surface={host}
          focusHome={focusHome}
          onPick={(color) => void notes.highlight(color)}
          onNote={() => void notes.write()}
          onCopy={() => void copy()}
          onRemove={() => row && void notes.remove(row.id)}
          onMore={(at) => {
            const marked = notes.current();
            if (marked) openMenu(passageContext(marked, at));
          }}
          onClose={notes.closeStrip}
          onEscape={row ? notes.closeStrip : notes.deselect}
          passes={notes.passes}
        />
      )}
      <NoteCard
        bookId={session.book.id}
        focusHome={focusHome}
        lines={notes.draftLines}
        layout={layout}
      />
    </>
  );
}
