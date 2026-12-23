import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { X } from 'lucide-react';
import type { Locator } from '@contract/types';
import { fontStack } from '../../engine/style/compileStyle';
import { useOverlay } from '../../state/overlayStore';
import { useSettings } from '../../state/settingsStore';
import { Button } from '../../ui/Button';
import { useScrollEdges } from '../../ui/scrollEdges';
import { Tooltip } from '../../ui/Tooltip';
import { NoteContent } from '../reader-parts/NoteContent';
import { noteFontSize } from '../reader-parts/noteType';
import type { ReaderSession } from '../reader/session/ReaderSession';
import { useFocusReturn } from '../reader/useFocusReturn';
import { bookPercent } from '../toc/bookPercent';
import { clearOf, useNoteCard } from './clearOfNote';
import { openingScroll } from './openingScroll';
import type { Reference } from './reference';
import { CARD_EDGE_PX, sideRoom } from './sideRoom';
import styles from './reference.module.css';

interface Props {
  session: ReaderSession;
  /** The reading surface. */
  host: RefObject<HTMLElement | null>;
  /** Pages actually shown. */
  pages: 1 | 2;
  /** Where the reader is: whether the passage is on the page changes with it. */
  position: Locator | null;
  focusHome: () => HTMLElement | null;
}

/** Width of the reading surface, and how far its right edge is from that of the window. */
function useSurface(host: RefObject<HTMLElement | null>) {
  const [box, setBox] = useState({ width: 0, right: 0 });
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const next = { width: r.width, right: window.innerWidth - r.right };
      setBox((b) => (b.width === next.width && b.right === next.right ? b : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [host]);
  return box;
}

/**
 * The passage kept beside the page: a card in the free margin, or, where the margin is too narrow,
 * a small tab at the edge that opens it over the text. Where the tab would lie on the text itself,
 * the title bar has a button instead (ReferenceButton).
 */
export function ReferencePanel({ session, host, pages, position, focusHome }: Props) {
  const { id, item, open, byKey } = useSyncExternalStore(
    session.reference.subscribe,
    session.reference.getState,
  );
  const surface = useSurface(host);
  const layout = useSettings((s) => s.effectiveStyle.layout);
  const fontPx = useSettings((s) => s.effectiveStyle.font.size);
  const room = sideRoom({
    width: surface.width,
    pages,
    pageGapPx: layout.pageGap,
    marginXPx: layout.marginX,
    maxLineWidthPx: layout.maxLineWidthEm ? layout.maxLineWidthEm * fontPx : null,
  });
  const beside = room.for === 'card';
  const floating = item !== null && !beside && open;
  const { setOpen, setInBar } = session.reference;
  const fold = () => {
    setOpen(false);
    session.panels.focusText();
  };
  useOverlay(useId(), 'panel', floating, fold);
  // There is room now: the card is there without being opened, and stays closed when it goes again.
  useEffect(() => {
    if (beside && open) setOpen(false);
  }, [beside, open, setOpen]);
  const note = useNoteCard();
  const inBar = surface.width > 0 && room.for === 'nothing';
  useEffect(() => setInBar(inBar), [inBar, setInBar]);

  if (!item || !surface.width) return null;
  if (!beside && !open)
    return room.for === 'tab' ? (
      <Tab right={surface.right} focusHome={focusHome} onOpen={session.panels.openReference} />
    ) : null;
  const over = {
    right: surface.right + CARD_EDGE_PX,
    width: Math.min(360, surface.width - 2 * CARD_EDGE_PX),
  };
  const right = window.innerWidth - over.right;
  const clear =
    note.box && clearOf(note.box, { left: right - over.width, right }, window.innerHeight);
  return (
    <Card
      key={id}
      session={session}
      item={item}
      position={position}
      floating={floating}
      takesFocus={floating && byKey}
      style={
        beside
          ? { right: surface.right + room.right, width: room.width }
          : { ...over, ...(clear && { top: clear.top, maxHeight: `min(60%, ${clear.maxHeight}px)` }) }
      }
      noteId={note.id}
      clear={clear !== null}
      onFold={fold}
      focusHome={focusHome}
    />
  );
}

function Tab({
  right,
  onOpen,
  focusHome,
}: {
  right: number;
  onOpen: (byKey: boolean) => void;
  focusHome: () => HTMLElement | null;
}) {
  const ref = useRef<HTMLElement>(null);
  useFocusReturn(ref, focusHome);
  return (
    <aside
      ref={ref}
      className={styles.tab}
      style={{ right }}
      aria-label="Reference"
      data-tab-first=""
    >
      <Tooltip label="Show the passage you kept">
        <button
          type="button"
          aria-expanded={false}
          onClick={(e) => onOpen(e.detail === 0)}
        >
          Reference
        </button>
      </Tooltip>
    </aside>
  );
}

const LINE_PX = 40;

function Card({
  session,
  item,
  position,
  floating,
  takesFocus,
  style,
  noteId,
  clear,
  onFold,
  focusHome,
}: {
  session: ReaderSession;
  item: Reference;
  position: Locator | null;
  floating: boolean;
  takesFocus: boolean;
  style: CSSProperties;
  /** The note that is being written, and whether the card has a place beside it. */
  noteId: number | null;
  clear: boolean;
  onFold: () => void;
  focusHome: () => HTMLElement | null;
}) {
  const card = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const bodyRef = useScrollEdges(body);
  const reading = useSettings((s) => s.effectiveStyle);
  // Where there is no room for both, the one opened last is on top.
  const [noteBefore] = useState(noteId);
  useFocusReturn(card, focusHome);
  // A mention deep in a long paragraph: that line is what was kept, so the card opens at it, with
  // whole lines before it.
  useLayoutEffect(() => {
    const el = body.current;
    const mark = el?.querySelector('mark')?.getClientRects()[0];
    if (!el || !mark) return;
    el.scrollTop = openingScroll({
      top: mark.top - el.getBoundingClientRect().top + el.scrollTop,
      height: mark.height,
      view: el.clientHeight,
      line: parseFloat(getComputedStyle(el).lineHeight),
    });
  }, []);
  useLayoutEffect(() => {
    if (takesFocus) body.current?.focus();
  }, [takesFocus]);

  const { text, target } = item;
  const place = typeof target === 'object' && !('href' in target) ? target : null;
  // Kept while the book was still being measured: its chapter is known by now.
  const { chapter, progress } = place && item.progress === null ? session.placeOf(place) : item;
  const here = useOnPage(session, place, position);
  const name = item.label ?? chapter ?? (progress === null ? 'Reference' : '');

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (floating) onFold();
      else session.panels.focusText();
      return;
    }
    const el = body.current;
    // A short passage leaves the reading keys to the book.
    if (!el || e.target !== el || el.scrollHeight <= el.clientHeight + 1) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const page = el.clientHeight * 0.85;
    const by: Record<string, number> = {
      ArrowUp: -LINE_PX,
      ArrowDown: LINE_PX,
      PageUp: -page,
      PageDown: page,
      ' ': e.shiftKey ? -page : page,
      Home: -el.scrollHeight,
      End: el.scrollHeight,
    };
    if (by[e.key] === undefined) return;
    e.preventDefault();
    el.scrollTop += by[e.key]!;
  };
  const go = () => {
    if (typeof target !== 'object') return;
    if (floating) onFold();
    session.goToPassage(target);
  };

  return (
    <aside
      ref={card}
      className={styles.card}
      data-floating={floating || undefined}
      data-raised={(floating && !clear && noteId !== null && noteId === noteBefore) || undefined}
      data-tab-first=""
      style={style}
      aria-label="Reference"
      onKeyDown={onKeyDown}
    >
      <p className={styles.head}>
        <span className={styles.name} title={name}>
          {name}
        </span>
        {progress !== null && <span>{bookPercent(progress)}</span>}
      </p>
      <div
        ref={bodyRef}
        className={styles.body}
        role="group"
        aria-label={name || 'Reference'}
        tabIndex={0}
        data-tab-stop=""
        lang={item.lang}
        dir="auto"
        style={{
          color: reading.colors.text,
          fontFamily: fontStack(reading.font),
          fontSize: noteFontSize(reading.font.size),
          lineHeight: reading.text.lineHeight,
        }}
      >
        {text.kind === 'passage' && text.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
        {text.kind === 'mention' && (
          <p>
            {text.excerpt.before}
            <mark>{text.excerpt.match}</mark>
            {text.excerpt.after}
          </p>
        )}
        {text.kind === 'note' && <NoteContent nodes={text.content} />}
      </div>
      <div className={styles.foot}>
        {here ? (
          <span>On this page</span>
        ) : target === 'lost' ? (
          <span>Not found in the text as it is now</span>
        ) : target === 'unsure' ? (
          <span>Its place can no longer be told for certain</span>
        ) : (
          <Button
            variant="ghost"
            className={styles.go}
            aria-disabled={target === 'looking' || undefined}
            onClick={go}
          >
            {text.kind === 'note' ? 'Go to note' : 'Go to passage'}
          </Button>
        )}
      </div>
      <Tooltip label="Close reference">
        <button
          type="button"
          className={styles.close}
          aria-label="Close reference"
          onClick={() => {
            session.reference.close();
            session.panels.focusText();
          }}
        >
          <X size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </Tooltip>
    </aside>
  );
}

/** Whether the passage can be read where the reader is. Looked at once the page has settled. */
function useOnPage(
  session: ReaderSession,
  place: Locator | null,
  position: Locator | null,
): boolean {
  const [here, setHere] = useState(() => place !== null && session.showsPassage(place));
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      setHere(place !== null && session.showsPassage(place)),
    );
    return () => cancelAnimationFrame(frame);
  }, [session, place, position]);
  return here;
}
