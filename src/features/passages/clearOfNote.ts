import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { READER_BAR_PX, READER_FOOTER_PX } from '../../engine/renderers/bars';
import type { Box } from '../notes/beside';
import { noteEditor } from '../notes/noteEditor';

/** From the window: clear of the title bar and of the footer. */
const TOP_PX = READER_BAR_PX + 20;
const FOOT_PX = READER_FOOTER_PX + 16;
const GAP_PX = 8;
/** The place, two lines of the passage and the button; with less there is nothing to read. */
const LEAST_PX = 124;

/**
 * Where the kept passage goes over the text while a note is written, so that both can be read: above
 * or below the note, where there is more room. Null: they do not meet, or there is no room.
 */
export function clearOf(
  note: Box,
  card: { left: number; right: number },
  height: number,
): { top: number; maxHeight: number } | null {
  if (note.right <= card.left || note.left >= card.right) return null;
  const above = note.top - GAP_PX - TOP_PX;
  const below = height - FOOT_PX - note.bottom - GAP_PX;
  if (Math.max(above, below) < LEAST_PX) return null;
  return above >= below
    ? { top: TOP_PX, maxHeight: above }
    : { top: note.bottom + GAP_PX, maxHeight: below };
}

/** The note card that is on the screen, for as long as there is one: which note, and where it is. */
export function useNoteCard(): { id: number | null; box: Box | null } {
  const id = useSyncExternalStore(noteEditor.subscribe, () => noteEditor.get()?.id ?? null);
  const [box, setBox] = useState<Box | null>(null);
  useLayoutEffect(() => {
    const el = id === null ? null : document.querySelector('[data-note-card]');
    if (!el) return;
    const measure = () => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      setBox({ left, top, right, bottom });
    };
    measure();
    // It grows with what is typed, and goes along when the text is laid out anew.
    const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    size?.observe(el);
    const place = new MutationObserver(measure);
    place.observe(el, { attributes: true, attributeFilter: ['style'] });
    return () => {
      size?.disconnect();
      place.disconnect();
      setBox(null);
    };
  }, [id]);
  return { id, box };
}
