import { useLayoutEffect, type RefObject } from 'react';
import { SURFACE_PRESS } from '../engine/input/pressArbiter';
import { byKeyboard } from './lastInput';

/**
 * Who has the keyboard when nobody asked for it. Every screen says once where its focus belongs
 * (useFocusHome), and whatever closes or disappears on it hands the focus back through here, without
 * knowing the screen.
 */
export interface Screen {
  home: () => HTMLElement | null | undefined;
  /** The reader: what a pointer closed leaves the keyboard to the text, and a press on the text is shared. */
  reading: boolean;
}
const screens: Screen[] = [];
export function addScreen(screen: Screen): () => void {
  screens.push(screen);
  return () => void screens.splice(screens.indexOf(screen), 1);
}
/** The one in front: what lies behind Settings is inert. */
const front = () => screens.findLast((s) => s.home()?.closest('[inert]') === null);

export const inReader = (): boolean => front()?.reading ?? false;
export const screenHome = (): HTMLElement | null => front()?.home() ?? null;
/** The element itself, never a control in it: the text may hold the "Try again" of a failed chapter. */
export const focusHome = (): void => screenHome()?.focus({ preventScroll: true });

/**
 * The note that is being written, while the reader does something else for a moment. It had the
 * keyboard when a press or a key began, and since then the focus has only been in what is open over
 * the screen. A press on the text, or a key or press that begins anywhere else, ends it.
 */
let writing: Element | null = null;
export function watchWriting(isOver: (el: Element) => boolean): void {
  if (typeof document === 'undefined') return;
  const next = () => {
    const at = document.activeElement;
    const card = at?.closest('[data-note-card]');
    if (card) writing = card;
    else if (!at || !isOver(at)) writing = null;
  };
  for (const type of ['keydown', 'pointerdown']) window.addEventListener(type, next, true);
  window.addEventListener(SURFACE_PRESS, () => (writing = null), true);
}
const noteInHand = (): HTMLElement | null =>
  writing?.isConnected && !writing.closest('[inert]') ? writing.querySelector('textarea') : null;
/**
 * Where the keyboard belongs when nothing else has a claim to it: the note that is being written goes
 * on, else the screen's home. Everything that ends, and every button that was only pressed, asks here.
 */
export const keyboardHome = (): HTMLElement | null => noteInHand() ?? screenHome();
export const giveKeyboard = (): void => keyboardHome()?.focus({ preventScroll: true });

export function nobodyHasFocus(): boolean {
  const at = document.activeElement;
  return !at || at === document.body || !!at.closest('[inert]');
}

/** What had the focus when something opened, and whether a key opened it. */
export interface Origin {
  el: HTMLElement | null;
  byKey: boolean;
}
export function origin(): Origin {
  const at = document.activeElement as HTMLElement | null;
  // A page of the book is never focused by itself: its keys come through the text around it.
  const el = at && at !== document.body && at.localName !== 'iframe' ? at : null;
  return { el, byKey: byKeyboard() };
}

/**
 * Something closes that `holds` the focus. After keys, opened and closed, what had it before gets it
 * back, if it can still take it. After the mouse a note that is being written does, else in the reader
 * the text, and elsewhere what had it before. Focus that has gone elsewhere stays there.
 */
export function giveBack(from: Origin | null, holds: (el: Element) => boolean): void {
  const at = document.activeElement;
  // A press on its own button closes it too, and the browser has put the focus there.
  if (!nobodyHasFocus() && !holds(at!) && at !== from?.el) return;
  const byKeys = from?.byKey && byKeyboard();
  if (from?.el && (byKeys || (!inReader() && !noteInHand()))) {
    from.el.focus({ preventScroll: true });
    if (document.activeElement === from.el) return;
  }
  giveKeyboard();
}

/**
 * For small controls that come and go: if one disappears while it has the focus, `to` gets it at once,
 * before the next key.
 */
export function useFocusReturn(
  ref: RefObject<HTMLElement | null>,
  to: () => HTMLElement | null = keyboardHome,
): void {
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el?.contains(document.activeElement)) to()?.focus({ preventScroll: true });
    };
  }, [ref, to]);
}
