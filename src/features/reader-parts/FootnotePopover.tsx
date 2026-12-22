import {
  createElement,
  Fragment,
  useId,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Popover } from '@base-ui/react/popover';
import { X } from 'lucide-react';
import { useOverlay } from '../../state/overlayStore';
import { Button } from '../../ui/Button';
import { focusHomeOnClose } from '../../ui/closeFocus';
import { useBookPress } from './bookPress';
import type { Footnote, NoteNode } from './footnotes';
import type { AnchorRect } from './place';
import { useLast } from './useLast';
import styles from './parts.module.css';

/** A note that is still being read from the book. */
export type PendingNote = Pick<Footnote, 'marker'> & { content: null };
/** Reading colours and type, so the note reads like the page it belongs to. */
export interface NoteTheme {
  background: string;
  text: string;
  accent: string;
  fontFamily?: string;
  /** Reading font size in px; the note is set a little smaller. */
  fontSizePx?: number;
  lineHeight?: number;
}
export interface FootnotePopoverProps {
  /** null = closed. */
  note: Footnote | PendingNote | null;
  /** The marker that opened it. Close the popover when the marker moves (useBookMove). */
  anchor: AnchorRect | null;
  theme?: NoteTheme;
  onClose: () => void;
  /** Leave the popover and show the note in the book: renderer.goTo({ href: note.href }). */
  onGoToNote: (note: Footnote) => void;
  /** A link inside the note; `href` is raw, relative to section `note.sectionIndex`. */
  onLink?: (href: string, note: Footnote) => void;
  /** Where focus goes on close: the reading surface. */
  focusHome?: () => HTMLElement | null;
}

const PAGE_KEYS = new Set(['PageDown', 'PageUp', 'ArrowLeft', 'ArrowRight']);
const LINE_PX = 40;

/**
 * A note shown at its marker. Escape, a page key, a press on the page or Close dismisses it; the
 * up and down arrows, Home and End move within a long one.
 */
export function FootnotePopover({
  note: current,
  anchor,
  theme,
  onClose,
  onGoToNote,
  onLink,
  focusHome,
}: FootnotePopoverProps) {
  const open = current !== null && anchor !== null;
  const note = useLast(current);
  const box = useLast(anchor);
  useOverlay(useId(), 'modal', open);
  useBookPress(open, onClose);
  const popup = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const title = useId();

  const onKey = (e: KeyboardEvent) => {
    const lines: Record<string, number> = {
      ArrowUp: -LINE_PX,
      ArrowDown: LINE_PX,
      Home: -Infinity,
      End: Infinity,
    };
    const by = lines[e.key];
    if (by !== undefined && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      const el = body.current;
      if (el) el.scrollTop = Math.min(el.scrollHeight, Math.max(0, el.scrollTop + by));
      return;
    }
    if (!PAGE_KEYS.has(e.key) && !(e.key === ' ' && e.target === popup.current)) return;
    e.preventDefault();
    const el = body.current;
    const dir =
      e.key === 'PageUp' || e.key === 'ArrowLeft' || (e.key === ' ' && e.shiftKey) ? -1 : 1;
    // A long note is paged first; at its end the key means "read on".
    const more =
      el &&
      !e.key.startsWith('Arrow') &&
      (dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0);
    if (more) el.scrollBy({ top: dir * el.clientHeight * 0.85 });
    else onClose();
  };
  return (
    <Popover.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Popover.Portal>
        <Popover.Positioner
          className={styles.notePositioner}
          anchor={
            box && {
              getBoundingClientRect: () =>
                new DOMRect(box.left, box.top, box.right - box.left, box.bottom - box.top),
            }
          }
          side="bottom"
          sideOffset={6}
          collisionPadding={12}
        >
          <Popover.Popup
            ref={popup}
            className={styles.note}
            style={
              {
                '--note-bg': theme?.background,
                '--note-fg': theme?.text,
                '--note-accent': theme?.accent,
              } as CSSProperties
            }
            aria-labelledby={title}
            initialFocus={popup}
            finalFocus={() => focusHomeOnClose(popup.current, focusHome)}
            onKeyDown={onKey}
          >
            {note && (
              <>
                <div className={styles.noteHead}>
                  <span id={title}>{note.marker ? `Note ${note.marker}` : 'Note'}</span>
                  <button
                    type="button"
                    className={styles.noteClose}
                    aria-label="Close note"
                    title="Close (Esc)"
                    onClick={onClose}
                  >
                    <X size={16} strokeWidth={1.5} aria-hidden />
                  </button>
                </div>
                <div
                  ref={body}
                  className={styles.noteBody}
                  style={{
                    fontFamily: theme?.fontFamily,
                    fontSize:
                      theme?.fontSizePx &&
                      Math.min(22, Math.max(14, Math.round(theme.fontSizePx * 0.88))),
                    lineHeight: theme?.lineHeight,
                  }}
                >
                  {note.content ? (
                    render(note.content, (href) => onLink?.(href, note))
                  ) : (
                    <p role="status">Loading note…</p>
                  )}
                </div>
                {note.content && (
                  <div className={styles.noteFoot}>
                    <Button
                      variant="ghost"
                      className={styles.noteGo}
                      onClick={() => onGoToNote(note)}
                    >
                      Go to note
                    </Button>
                  </div>
                )}
              </>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** NoteNode tree to elements. Tags come from the allow-list in readNote; no attribute is copied. */
function render(nodes: readonly NoteNode[], follow: (href: string) => void): ReactNode {
  return nodes.map((n, i) => {
    if (typeof n === 'string') return <Fragment key={i}>{n}</Fragment>;
    const { tag, href, lang, dir } = n;
    const children = n.children.length ? render(n.children, follow) : undefined;
    if (tag === 'a') {
      // No real href: the app window must never navigate to something a book says.
      return (
        <span
          key={i}
          role="link"
          tabIndex={0}
          className={styles.noteLink}
          onClick={() => follow(href ?? '')}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            follow(href ?? '');
          }}
        >
          {children}
        </span>
      );
    }
    return createElement(tag, { key: i, lang, dir }, children);
  });
}
