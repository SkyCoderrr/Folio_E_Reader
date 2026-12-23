import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { SurfacePress } from '../engine/input/pressArbiter';
import { focusHome, giveBack, origin, type Origin } from '../ui/focusHome';

/**
 * What is open on top of the current screen (#13). Each thing that opens registers here once, with
 * its nature and its close(), and this store alone decides what a press on the text, Escape, another
 * thing that opens, or a book that moves closes, and who has the keyboard then. No DOM queries, no
 * observers.
 *  - 'modal': a menu or a dialog. It has the keyboard to itself. A menu passes a close() and is
 *    temporary; a dialog passes none, only its own answer (or Escape) closes it.
 *  - 'popover': Go to, Layout, a footnote, a font list. Temporary. Reading keys are off, the
 *    shortcuts of the reader's other parts are not.
 *  - 'bar': the small bar at a passage. Temporary, and it takes no keys at all.
 *  - 'panel': beside or over the text (Appearance, Contents, a kept passage, a note). Reading keys
 *    work while the focus is not in it. Temporary, unless it is `kept`.
 *  - 'screen': a full-window screen over the app (Settings).
 */
export type OverlayKind = 'modal' | 'popover' | 'bar' | 'panel' | 'screen';
export type CloseReason = 'escape' | 'press' | 'opener' | 'move';

export interface Overlay {
  id: string;
  kind: OverlayKind;
  close?: (reason: CloseReason) => void;
  /** A panel that stays until the reader closes it: it has room of its own, or holds their work. */
  kept?: () => boolean;
  /** The panel it may lie over, instead of taking its place. */
  over?: string;
  /** It stays when the book moves under it: the reader looks around to judge a setting. */
  stays?: boolean;
  /** A bar: this press closes it, and still does what it would have done without it. */
  passes?: (press: SurfacePress) => boolean;
  /**
   * Whether an element is in it. With this the store returns the focus when it closes: to what had it
   * when it opened, else to the screen (giveBack).
   */
  holds?: (el: Element) => boolean;
  /** It opens without taking the focus, so there is nobody to give it back to but the screen. */
  leavesFocus?: boolean;
}
interface Open extends Overlay {
  from: Origin | null;
}

let stack: readonly Open[] = [];
const listeners = new Set<() => void>();
const publish = (next: readonly Open[]) => {
  stack = next;
  listeners.forEach((fn) => fn());
};

const isTemporary = (o: Overlay): boolean =>
  o.kind === 'panel' ? !o.kept?.() : o.kind !== 'screen' && o.close !== undefined;
/**
 * One temporary thing at a time. A menu, a popover or a bar goes whatever opens; a panel only for
 * something else that wants its place: a menu is just passing, and what is kept has its own room.
 */
const makesWay = (o: Overlay, next: Overlay): boolean =>
  isTemporary(o) &&
  (o.kind !== 'panel' ||
    ((next.kind === 'panel' || next.kind === 'popover') && isTemporary(next) && next.over !== o.id));

/** Who had the keyboard before gets it back, before anything else happens. */
const release = (gone: readonly Open[]) => gone.forEach((o) => o.holds && giveBack(o.from, o.holds));
function leave(gone: readonly Open[]): void {
  if (!gone.length) return;
  publish(stack.filter((o) => !gone.includes(o)));
  release(gone);
}
function closeAll(which: (o: Overlay) => boolean, reason: CloseReason): readonly Overlay[] {
  const gone = stack.filter(which);
  leave(gone);
  gone.forEach((o) => o.close?.(reason));
  return gone;
}

export const overlays = {
  /** Something opens, or is asked for again: it comes on top, and what has to make way closes. */
  open(overlay: Overlay): void {
    const { id, holds, leavesFocus } = overlay;
    const before = stack.find((o) => o.id === id);
    const gone = stack.filter((o) => o !== before && makesWay(o, overlay));
    release(gone);
    let from = before?.from ?? null;
    if (holds && !leavesFocus && !(document.activeElement && holds(document.activeElement))) from = origin();
    publish([...stack.filter((o) => o !== before && !gone.includes(o)), { ...overlay, from }]);
    gone.forEach((o) => o.close?.('opener'));
  },
  /** It has closed, or is about to. */
  close(id: string): void {
    leave(stack.filter((o) => o.id === id));
  },
  /**
   * A press on the text or its margin, with any button, closes all that is temporary. The answer is
   * what of the press is used up by that: all of it, only its click (behind a bar the text is free to
   * be selected anew), or nothing. The browser does not see one that is used up, so the text gets the
   * keyboard here.
   */
  press(press: SurfacePress): SurfacePress['consumed'] {
    const goesOn = stack.filter((o) => o.kind === 'bar').every((o) => o.passes?.(press));
    const gone = closeAll(isTemporary, 'press');
    if (overlays.has('modal')) return 'press';
    if (gone.some((o) => o.kind !== 'bar')) {
      focusHome();
      return 'press';
    }
    return gone.length && !goesOn ? 'click' : false;
  },
  /** The reader moves the book. */
  bookMoved(): void {
    closeAll((o) => o.kind !== 'panel' && isTemporary(o) && !o.stays, 'move');
  },
  /** The reader does something else than what a menu, a popover or a bar is for. */
  makeWay(): void {
    closeAll((o) => o.kind !== 'panel' && isTemporary(o), 'opener');
  },
  /**
   * Escape: closes the top one and returns true. A dialog on top closes itself (true: Escape is
   * spoken for); false = nothing is open. `temporary`: only if that one is.
   */
  dismissTop(temporary = false): boolean {
    const top = stack[stack.length - 1];
    if (!top || (temporary && top.kind !== 'modal' && !isTemporary(top))) return false;
    if (top.close) closeAll((o) => o === top, 'escape');
    return true;
  },
  top(): Overlay | undefined {
    return stack[stack.length - 1];
  },
  any(): boolean {
    return stack.length > 0;
  },
  has(kind: OverlayKind): boolean {
    return stack.some((o) => o.kind === kind);
  },
  /** Something covers the reading: auto-scroll, the reading clock and the reading keys pause. */
  covering(): boolean {
    return stack.some((o) => o.kind !== 'panel' && o.kind !== 'bar');
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  snapshot(): readonly Overlay[] {
    return stack;
  },
  /** Tests. */
  reset(): void {
    publish([]);
  },
};

/** Registers an overlay while `open` is true; what `close`, `kept` and `passes` do may change meanwhile. */
export function useOverlay(
  id: string,
  kind: OverlayKind,
  open: boolean,
  close?: Overlay['close'],
  nature: Pick<Overlay, 'kept' | 'over' | 'stays' | 'passes' | 'holds' | 'leavesFocus'> = {},
): void {
  const latest = useRef({ close, nature });
  useLayoutEffect(() => {
    latest.current = { close, nature };
  });
  // Before what opens takes the focus. The end is an effect: React itself puts the focus back where it
  // was while it changes the page.
  useLayoutEffect(() => {
    if (!open) return;
    overlays.open({
      id,
      kind,
      close: close && ((reason) => latest.current.close?.(reason)),
      kept: () => latest.current.nature.kept?.() ?? false,
      passes: (press) => latest.current.nature.passes?.(press) ?? false,
      over: nature.over,
      stays: nature.stays,
      holds: nature.holds,
      leavesFocus: nature.leavesFocus,
    });
  }, [id, kind, open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open) return () => overlays.close(id);
  }, [id, kind, open]);
}

export function useOverlays(): readonly Overlay[] {
  return useSyncExternalStore(overlays.subscribe, overlays.snapshot);
}
