import { useLayoutEffect, type RefObject } from 'react';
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
 * Something closes that `holds` the focus: what had it before gets it back, if it can still take it.
 * In the reader that is so after keys, opened and closed, and for a note that is being written; else
 * the keyboard is the text's. Focus that has gone elsewhere stays there.
 */
export function giveBack(from: Origin | null, holds: (el: Element) => boolean): void {
  const at = document.activeElement;
  // A press on its own button closes it too, and the browser has put the focus there.
  if (!nobodyHasFocus() && !holds(at!) && at !== from?.el) return;
  const writing = from?.el?.localName === 'textarea';
  if (from?.el && (writing || !inReader() || (from.byKey && byKeyboard()))) {
    from.el.focus({ preventScroll: true });
    if (document.activeElement === from.el) return;
  }
  focusHome();
}

/**
 * For small controls that come and go: if one disappears while it has the focus, `to` (default the
 * screen's home) gets it at once, before the next key.
 */
export function useFocusReturn(
  ref: RefObject<HTMLElement | null>,
  to: () => HTMLElement | null = screenHome,
): void {
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el?.contains(document.activeElement)) to()?.focus({ preventScroll: true });
    };
  }, [ref, to]);
}
