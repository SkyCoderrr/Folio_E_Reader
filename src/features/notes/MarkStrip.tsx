import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { Copy, Ellipsis, NotebookPen, Trash2 } from 'lucide-react';
import type { Annotation } from '@contract/types';
import type { SurfacePress } from '../../engine/input/pressArbiter';
import { READER_BAR_PX } from '../../engine/renderers/bars';
import { useOverlay } from '../../state/overlayStore';
import { IconButton } from '../../ui/IconButton';
import { useBookMove } from '../reader-parts/place';
import type { Strip } from '../reader/session/readerNotes';
import { useFocusReturn } from '../../ui/focusHome';
import { placeBeside, placeOver, type Box, type Spot } from './beside';
import { ColorDots } from './ColorDots';
import styles from './notes.module.css';

/** Clear of the title bar, which comes down from the top edge, and of the edges. */
const TOP_PX = READER_BAR_PX + 8;
const EDGE_PX = 8;

export interface MarkStripProps {
  strip: Strip;
  /** The highlight it was opened for; null: selected text. */
  row: Annotation | null;
  surface: RefObject<HTMLElement | null>;
  onPick(color: Annotation['color']): void;
  onNote(): void;
  onCopy(): void;
  onRemove(): void;
  onMore(at: { x: number; y: number }): void;
  onClose(): void;
  /** Escape: selected text is let go with its bar. */
  onEscape(): void;
  /** A press on the text that goes on when it has closed the bar. */
  passes(press: SurfacePress): boolean;
}

/**
 * The bar at selected text or at a highlight. It takes no focus: the text stays selected and the
 * reading keys keep working. Tab goes to it, the arrows move along it.
 */
export function MarkStrip({
  strip,
  row,
  surface,
  onPick,
  onNote,
  onCopy,
  onRemove,
  onMore,
  onClose,
  onEscape,
  passes,
}: MarkStripProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  useFocusReturn(ref);
  useBookMove(strip.place, onClose);
  useOverlay('reader.mark-strip', 'bar', true, (by) => (by === 'escape' ? onEscape() : onClose()), { passes });
  // From selected text, where the app's own way to the first panel does not reach.
  useEffect(() => {
    const onTab = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
      const first = ref.current?.querySelector('button');
      if (!first) return;
      e.preventDefault();
      e.stopPropagation();
      window.focus();
      first.focus();
    };
    strip.doc.addEventListener('keydown', onTab, true);
    return () => strip.doc.removeEventListener('keydown', onTab, true);
  }, [strip.doc]);
  useLayoutEffect(() => {
    const el = ref.current;
    const page = surface.current?.getBoundingClientRect();
    if (!el || !page) return;
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    const area: Box = {
      left: page.left + EDGE_PX,
      top: page.top + TOP_PX,
      right: page.right - EDGE_PX,
      bottom: page.bottom - EDGE_PX,
    };
    setSpot(placeBeside(strip.lines, size, area) ?? placeOver(strip.at, size, area));
  }, [strip, surface, row?.note]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...e.currentTarget.querySelectorAll('button')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: buttons.length - 1 }[e.key];
    if (to === undefined || at < 0) return;
    e.preventDefault();
    buttons[(to + buttons.length) % buttons.length]!.focus();
  };
  const note = row?.note;
  const above = spot?.side === 'above'; // over a passage the names go up too, away from its words
  return (
    <div
      ref={ref}
      className={styles.strip}
      role="toolbar"
      aria-label={row ? 'Highlight' : 'Selected text'}
      data-tab-first=""
      style={spot ? { left: spot.left, top: spot.top } : { left: 0, top: 0, visibility: 'hidden' }}
      onKeyDown={onKeyDown}
      // The text keeps the focus, and with it the look of selected text.
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className={styles.stripBar}>
        <ColorDots label="Highlight colour" value={row?.color ?? null} onPick={onPick} above={above} />
        <span className={styles.divider} />
        <IconButton
          above={above}
          label={note ? 'Edit note' : 'Add note'}
          action="annotation.note"
          onClick={onNote}
        >
          <NotebookPen size={18} strokeWidth={1.5} aria-hidden />
        </IconButton>
        <IconButton above={above} label="Copy" shortcut={row ? undefined : 'Ctrl+C'} onClick={onCopy}>
          <Copy size={18} strokeWidth={1.5} aria-hidden />
        </IconButton>
        {row && (
          <IconButton
            above={above}
            label={note ? 'Remove highlight and note' : 'Remove highlight'}
            onClick={onRemove}
          >
            <Trash2 size={18} strokeWidth={1.5} aria-hidden />
          </IconButton>
        )}
        <IconButton
          above={above}
          label="More"
          aria-haspopup="menu"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            onMore({ x: box.left, y: box.bottom + 4 });
          }}
        >
          <Ellipsis size={18} strokeWidth={1.5} aria-hidden />
        </IconButton>
      </div>
      {note && (
        <p className={styles.stripNote} dir="auto" onClick={onNote}>
          {note}
        </p>
      )}
    </div>
  );
}
