import type { MenuEntry } from '../../ui/Menu';
import type { ReaderContext } from '../reader-parts/readerContext';
import type { Passage } from '../passages/passage';
import type { ReaderSession } from '../reader/session/ReaderSession';

/** What the context menu offers for highlights: on selected text, and on a highlight itself. */
export function noteMenu(
  session: ReaderSession | null,
  keys: { highlight?: string; note?: string },
) {
  if (!session) return {};
  const { notes } = session;
  const entriesFor = (id: string): MenuEntry[] => {
    const noted = notes.getState().rows.find((r) => r.id === id)?.note != null;
    return [
      { label: noted ? 'Edit note…' : 'Add note…', onSelect: () => void notes.edit(id) },
      {
        label: noted ? 'Remove highlight and note' : 'Remove highlight',
        onSelect: () => void notes.remove(id),
      },
    ];
  };
  return {
    markItems: ({ sectionIndex }: ReaderContext, { start, end }: Passage): MenuEntry[] => {
      const same = notes
        .getState()
        .rows.find(
          ({ anchor: a }) =>
            a.sectionIndex === sectionIndex && a.startChar === start && a.endChar === end,
        );
      if (same) return entriesFor(same.id);
      return [
        { label: 'Highlight', shortcut: keys.highlight, onSelect: () => void notes.highlight() },
        { label: 'Add note…', shortcut: keys.note, onSelect: () => void notes.write() },
      ];
    },
    highlightItems: ({ sectionIndex, x, y }: ReaderContext): MenuEntry[] => {
      const row = notes.hitAt(sectionIndex, x, y);
      return row ? entriesFor(row.id) : [];
    },
  };
}
