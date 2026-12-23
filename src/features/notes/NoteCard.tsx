import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { READER_BAR_PX, READER_FOOTER_PX } from '../../engine/renderers/bars';
import { NOTE_MAX } from '../../ipc/annotationLimits';
import { overlays } from '../../state/overlayStore';
import { Button } from '../../ui/Button';
import { screenHome, useFocusReturn } from '../../ui/focusHome';
import { Tooltip } from '../../ui/Tooltip';
import { placeBeside } from './beside';
import { ColorDots } from './ColorDots';
import { noteEditor, type NoteDraft } from './noteEditor';
import { COLOR_NAMES } from './noteText';
import styles from './notes.module.css';

const SETTLE_MS = 300;
const OVERLAY = 'note-editor';
const EDGE_PX = 12;
/** Title bar above, footer below. */
const TOP_PX = READER_BAR_PX + 8;
const FOOT_PX = READER_FOOTER_PX + 8;
/** Room for a note of a few lines; it grows away from the passage. */
const SIZE = { width: 360, height: 232 };

/** Beside the passage where that can be, else in the lower corner. Never off the window. */
function place(near: NoteDraft['near']): CSSProperties {
  const [w, h] = [window.innerWidth, window.innerHeight];
  const width = Math.min(SIZE.width, w - 2 * EDGE_PX);
  const area = { left: EDGE_PX, top: TOP_PX, right: w - EDGE_PX, bottom: h - FOOT_PX };
  const spot = placeBeside(near, { width, height: SIZE.height }, area);
  if (!spot)
    return {
      width,
      right: EDGE_PX,
      bottom: Math.min(FOOT_PX, h / 8),
      maxHeight: h - TOP_PX - EDGE_PX,
    };
  const { left, top, side } = spot;
  const end = top + SIZE.height;
  return side === 'above' || (side !== 'below' && end > h / 2)
    ? { width, left, bottom: h - end, maxHeight: end - TOP_PX }
    : { width, left, top, maxHeight: area.bottom - top };
}

interface CardProps {
  /** Where the passage is now, if it can be seen; and a number that is another when that may have changed. */
  lines?: () => NoteDraft['near'];
  layout?: number;
}

/** The note that is being written, for as long as there is one that belongs here. */
export function NoteCard(props: CardProps & { bookId?: string }) {
  const { bookId, ...card } = props;
  const draft = useSyncExternalStore(noteEditor.subscribe, noteEditor.get);
  if (!draft || (bookId !== undefined && draft.bookId !== bookId)) return null;
  return <Card key={draft.id} draft={draft} {...card} />;
}

function Card({ draft, lines, layout }: CardProps & { draft: NoteDraft }) {
  const card = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const back = useRef<Element | null>(null);
  const [style, setStyle] = useState<CSSProperties>(() => place(draft.near));
  // Closed with the focus in it, it goes back to the row it was opened from, else to the text.
  const [home] = useState(() => () => {
    const from = back.current as HTMLElement | null;
    return from?.isConnected &&
      from !== document.body &&
      from.localName !== 'iframe' &&
      !from.closest('[inert]')
      ? from
      : screenHome();
  });
  useFocusReturn(card, home);
  useLayoutEffect(() => {
    back.current = document.activeElement;
    const el = field.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  useEffect(() => {
    if (draft.focus) field.current?.focus({ preventScroll: true });
  }, [draft.focus]);
  const again = useRef<() => void>(() => undefined);
  useEffect(() => {
    again.current = () => {
      const now = lines?.() ?? [];
      setStyle(place(now.length ? now : draft.near));
    };
  });
  // The text needs a moment to find its place in a window of another size, or on pages of another kind.
  const first = useRef(layout);
  useEffect(() => {
    let timer = 0;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => again.current(), SETTLE_MS);
    };
    if (layout !== first.current) later();
    window.addEventListener('resize', later);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', later);
    };
  }, [layout]);
  // Escape with the focus in the text. It may stay open to ask, and is on top again then.
  useEffect(() => {
    const register = () =>
      overlays.open({
        id: OVERLAY,
        kind: 'panel',
        kept: () => true,
        close: () => {
          if (noteEditor.close()) return;
          register();
          field.current?.focus({ preventScroll: true });
        },
      });
    register();
    return () => overlays.close(OVERLAY);
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return; // the input method's own Enter and Escape
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void noteEditor.save();
    else if (e.key === 'Escape') noteEditor.close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const { text, color, quote, asking, saving, problem } = draft;
  const isNew = draft.row === null;
  const canSave = isNew || noteEditor.changed();
  return (
    <aside
      ref={card}
      className={styles.card}
      style={style}
      data-note-card=""
      data-note-color={color}
      aria-label={isNew ? 'New note' : 'Note'}
      onKeyDown={onKeyDown}
      // The card is where the reader writes: a press beside the field stays in it.
      onMouseDown={(e) => {
        if ((e.target as Element).closest('button, textarea')) return;
        e.preventDefault();
        field.current?.focus({ preventScroll: true });
      }}
    >
      <p className={styles.cardQuote} dir="auto" title={COLOR_NAMES[color]}>
        {quote}
      </p>
      <textarea
        ref={field}
        className={styles.field}
        aria-label="Note"
        placeholder="Write a note"
        dir="auto"
        maxLength={NOTE_MAX}
        value={text}
        // Read, not disabled, while it is written: the focus stays.
        readOnly={saving}
        onChange={(e) => noteEditor.edit({ text: e.target.value })}
      />
      <p
        className={styles.cardStatus}
        role={problem ? 'alert' : 'status'}
        data-problem={problem ? '' : undefined}
      >
        {problem
          ? `Not saved. ${problem}`
          : asking
            ? 'This note has changes that are not saved.'
            : ''}
      </p>
      <div className={styles.cardFoot}>
        <ColorDots
          label="Highlight colour"
          value={color}
          onPick={(c) => noteEditor.edit({ color: c })}
        />
        <span className={styles.space} />
        {asking || problem ? (
          <Button variant="ghost" onClick={noteEditor.discard}>
            Discard
          </Button>
        ) : (
          <Button variant="ghost" onClick={() => noteEditor.close()}>
            Cancel
          </Button>
        )}
        <Tooltip label="Save" shortcut="Ctrl+Enter">
          <Button
            variant="primary"
            aria-disabled={!canSave || saving || undefined}
            aria-keyshortcuts="Control+Enter"
            onClick={() => canSave && void noteEditor.save()}
          >
            Save
          </Button>
        </Tooltip>
      </div>
    </aside>
  );
}
