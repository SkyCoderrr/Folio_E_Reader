import { useEffect, useRef } from 'react';
import type { SurfacePress } from '../engine/input/pressArbiter';

/**
 * What is open on the current screen (#13); which screen that is, navigation.ts knows. Each thing that opens registers here once, with
 * its nature and its close(), and this store alone decides what a press on the text, Escape, another
 * thing that opens, or a book that moves closes. No DOM queries, no observers.
 *  - 'modal': a menu or a dialog. It has the keyboard to itself. A menu passes a close() and is
 *    temporary; a dialog passes none, only its own answer (or Escape) closes it.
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
}

let stack: readonly Overlay[] = [];
/** The panels of the screen that Settings covers: out of reach, and back when it goes (null: none is covered). */
let covered: readonly Overlay[] | null = null;
const listeners = new Set<() => void>();
const publish = (next: readonly Overlay[]) => {
  stack = next;
  listeners.forEach((fn) => fn());
};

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

function closeAll(which: (o: Overlay) => boolean, reason: CloseReason, opening?: Overlay): readonly Overlay[] {
  const gone = stack.filter(which);
  if (gone.length || opening) {
    const rest = stack.filter((o) => !gone.includes(o));
    publish(opening ? [...rest, opening] : rest);
    gone.forEach((o) => o.close?.(reason));
  }
  return gone;
}

export const overlays = {
  /** Something opens, or is asked for again: it comes on top, and what has to make way closes. */
  open(overlay: Overlay): void {
    // Settings has no panel or bar: this one is the book's, which got other room under it.
    if (covered && (overlay.kind === 'panel' || overlay.kind === 'bar'))
      return void (covered = [...covered.filter((o) => o.id !== overlay.id), overlay]);
    stack = stack.filter((o) => o.id !== overlay.id);
    closeAll((o) => makesWay(o, overlay), 'opener', overlay);
  },
  /** It has closed. */
  close(id: string): void {
    covered &&= covered.filter((o) => o.id !== id);
    if (stack.some((o) => o.id === id)) publish(stack.filter((o) => o.id !== id));
  },
  /** Settings covers the screen, or no longer does. */
  cover(by: boolean): void {
    if (by === !!covered) return;
    if (by) {
      overlays.makeWay();
      covered = stack;
      publish([]);
    } else {
      const back = covered!;
      covered = null;
      back.forEach((o) => overlays.open(o));
    }
  },
  /**
   * A press on the text or its margin, with any button, closes all that is temporary. The answer is
   * what of the press is used up by that: all of it, only its click (behind a bar the text is free to
   * be selected anew), or nothing.
   */
  press(press: SurfacePress): SurfacePress['consumed'] {
    const goesOn = stack.filter((o) => o.kind === 'bar').every((o) => o.passes?.(press));
    const gone = closeAll(isTemporary, 'press');
    if (gone.some((o) => o.kind !== 'bar') || overlays.has('modal')) return 'press';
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
    covered = null;
    publish([]);
  },
};

/** Registers an overlay while `open` is true; what `close`, `kept` and `passes` do may change meanwhile. */
export function useOverlay(
  id: string,
  kind: OverlayKind,
  open: boolean,
  close?: Overlay['close'],
  nature: Pick<Overlay, 'kept' | 'over' | 'stays' | 'passes'> = {},
): void {
  const latest = useRef({ close, nature });
  useEffect(() => {
    latest.current = { close, nature };
  });
  useEffect(() => {
    if (!open) return;
    overlays.open({
      id,
      kind,
      close: close && ((reason) => latest.current.close?.(reason)),
      kept: () => latest.current.nature.kept?.() ?? false,
      passes: (press) => latest.current.nature.passes?.(press) ?? false,
      over: nature.over,
      stays: nature.stays,
    });
    return () => overlays.close(id);
  }, [id, kind, open]); // eslint-disable-line react-hooks/exhaustive-deps
}
