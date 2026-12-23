import { useEffect, useLayoutEffect, useRef } from 'react';
import type { SurfacePress } from '../engine/input/pressArbiter';
import { focusHome, giveBack, origin, watchWriting, type Origin } from '../ui/focusHome';

/**
 * What is open on the current screen (#13); which screen that is, navigation.ts knows. Each thing that
 * opens registers here once, with its nature and its close(), and this store alone decides what a press
 * on the text, Escape, another thing that opens, or a book that moves closes, and who has the keyboard
 * then. No DOM queries, no observers.
 *  - 'modal': a menu, a picture or a dialog. It has the keyboard to itself. The first two pass a
 *    close() and are temporary; a dialog passes none, only its own answer (or Escape) closes it.
 *  - 'popover': Go to, Layout, a footnote, a font list. Temporary. Reading keys are off, the
 *    shortcuts of the reader's other parts are not.
 *  - 'bar': the small bar at a passage. Temporary, and it takes no keys at all.
 *  - 'panel': beside or over the text (Appearance, Contents, a kept passage, a note). Reading keys
 *    work while the focus is not in it. Temporary, unless it is `kept`.
 */
export type OverlayKind = 'modal' | 'popover' | 'bar' | 'panel';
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
  /** Work in it that would be lost if Folio ended now: another text whenever it is different. */
  unsaved?: () => string | false;
  /** It opens without taking the focus, so there is nobody to give it back to but the screen. */
  leavesFocus?: boolean;
}
interface Open extends Overlay {
  from: Origin | null;
}

let stack: readonly Open[] = [];
/** The panels of the screen that Settings covers: out of reach, and back when it goes (null: none is covered). */
let covered: readonly Open[] | null = null;
const listeners = new Set<() => void>();
const publish = (next: readonly Open[]) => {
  stack = next;
  listeners.forEach((fn) => fn());
};

// Settings covers the note with the rest of its screen: it is over it, all of it.
watchWriting((el) => covered !== null || stack.some((o) => o.holds?.(el)));

const isTemporary = (o: Overlay): boolean =>
  o.kind === 'panel' ? !o.kept?.() : o.close !== undefined;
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
/** On top. `from` is asked once what makes way has given the focus back. */
function put(overlay: Overlay, from: () => Origin | null): void {
  const rest = stack.filter((o) => o.id !== overlay.id);
  const gone = rest.filter((o) => makesWay(o, overlay));
  release(gone);
  publish([...rest.filter((o) => !gone.includes(o)), { ...overlay, from: from() }]);
  gone.forEach((o) => o.close?.('opener'));
}

export const overlays = {
  /** Something opens, or is asked for again: it comes on top, and what has to make way closes. */
  open(overlay: Overlay): void {
    const { id, holds, leavesFocus } = overlay;
    const known = (covered ?? stack).find((o) => o.id === id)?.from ?? null;
    // Settings has no panel or bar: this one is the book's, which got other room under it.
    if (covered && (overlay.kind === 'panel' || overlay.kind === 'bar'))
      return void (covered = [...covered.filter((o) => o.id !== id), { ...overlay, from: known }]);
    const has = () => !!document.activeElement && !!holds?.(document.activeElement);
    put(overlay, () => (holds && !leavesFocus && !has() ? origin() : known));
  },
  /** It is there again without being asked for: under what the reader has opened, which stays. */
  restore(overlay: Overlay): void {
    const under = (list: readonly Open[]) => [{ ...overlay, from: null }, ...list.filter((o) => o.id !== overlay.id)];
    if (covered) covered = under(covered);
    else publish(under(stack));
  },
  /** It has closed, or is about to. */
  close(id: string): void {
    overlays.take(id)();
  },
  /** The same in two steps: it is out of the store now, and the answer gives the keyboard back. */
  take(id: string): () => void {
    covered &&= covered.filter((o) => o.id !== id);
    const gone = stack.filter((o) => o.id === id);
    if (gone.length) publish(stack.filter((o) => !gone.includes(o)));
    return () => release(gone);
  },
  /** Settings covers the screen, or no longer does. It never does while a dialog waits (openSettings). */
  cover(by: boolean): void {
    if (by === !!covered) return;
    if (by) {
      overlays.makeWay();
      covered = stack;
      publish([]);
    } else {
      const back = covered!;
      covered = null;
      back.forEach((o) => put(o, () => o.from));
    }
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
  /** A dialog waits for its answer, and nothing else can close it. A list may lie over it. */
  asking(): boolean {
    return stack.some((o) => o.kind === 'modal' && !o.close);
  },
  /** What is typed in a dialog and would be lost if Folio ended now. */
  unsaved(): string | false {
    return stack.map((o) => o.unsaved?.()).find(Boolean) ?? false;
  },
  /** Something that has the pointer to itself is on top, and the element is not in it. */
  outOfReach(el: Element): boolean {
    const top = stack.findLast((o) => o.kind === 'modal' || o.kind === 'popover');
    return !!top?.holds && !top.holds(el);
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
    covered = null;
    publish([]);
  },
};

/** Registers an overlay while `open` is true; what its functions do may change meanwhile. */
export function useOverlay(
  id: string,
  kind: OverlayKind,
  open: boolean,
  close?: Overlay['close'],
  nature: Pick<Overlay, 'kept' | 'over' | 'stays' | 'passes' | 'holds' | 'unsaved' | 'leavesFocus'> = {},
): void {
  const latest = useRef({ close, nature });
  useLayoutEffect(() => {
    latest.current = { close, nature };
  });
  const giveKeyboard = useRef<() => void>(undefined);
  // It opens before it takes the focus, and it is gone before anything that comes in its place opens,
  // maybe under the same id: React ends all of these effects before it starts the next ones.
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
      unsaved: () => latest.current.nature.unsaved?.() ?? false,
      leavesFocus: nature.leavesFocus,
    });
    return () => void (giveKeyboard.current = overlays.take(id));
  }, [id, kind, open]); // eslint-disable-line react-hooks/exhaustive-deps
  // The keyboard later: React itself puts the focus back where it was while it changes the page.
  useEffect(() => {
    if (open) return () => giveKeyboard.current?.();
  }, [id, kind, open]);
}
