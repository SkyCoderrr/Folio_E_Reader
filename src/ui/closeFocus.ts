/** Whether an open/close was done from the keyboard (a key, or a click a key produced: detail 0). */
export function fromKeyboard(e: Event | undefined): boolean {
  if (!e) return false;
  if (e.type.startsWith('key')) return true;
  return e.type === 'click' && (e as MouseEvent).detail === 0;
}

export interface CloseFocusInput {
  /** Base UI's close interaction type ('keyboard', 'mouse', 'touch', 'pen', ''). */
  closeType: string;
  popup: HTMLElement | null;
  trigger: HTMLElement | null;
  openedByKeyboard: boolean;
  /** The reader's text, when the menu belongs to the reader. */
  home?: () => HTMLElement | null;
}

/** Focus is where the popup left it: in it, on its trigger or nowhere, not on something newly opened. */
const isLeft = (popup: HTMLElement | null, trigger?: HTMLElement | null): boolean => {
  const active = document.activeElement;
  return !active || active === document.body || active === trigger || !!popup?.contains(active);
};

/**
 * For Base UI `finalFocus`: sends focus to `home`, or (true) to the trigger when there is none.
 * Base UI would focus the first control inside `home`: in the reader's text that is the "Try again"
 * of a chapter that failed to load, perhaps off screen, which then takes Space from the text. So
 * the element itself is focused here, at the moment Base UI does it (once the popup is gone from
 * the page), unless a command has moved focus by then.
 */
export function focusHomeOnClose(
  popup: HTMLElement | null,
  home?: () => HTMLElement | null,
  trigger?: HTMLElement | null,
): boolean {
  const target = home?.();
  if (!target) return true;
  queueMicrotask(() => {
    const active = document.activeElement;
    const inBook = active?.localName === 'iframe' && target.contains(active);
    if (popup?.isConnected && popup.hasAttribute('data-open')) return; // asked, but it stays open
    if (inBook || isLeft(popup, trigger)) target.focus({ preventScroll: true });
  });
  return false;
}

/**
 * Where focus goes when a menu or popover closes (Base UI `finalFocus`, read when the popup goes):
 *  - a command that moved focus elsewhere (Settings, a dialog, a panel field) keeps it;
 *  - opened and closed from the keyboard: back to the trigger, keyboard users keep their place (G0);
 *  - otherwise (a pointer was involved): `home` (the reader's text) when there is one, else the
 *    trigger, so the reading keys work at once and the chrome can hide again (#21).
 * No timers and no close-complete callback (#21, G-PM5).
 */
export function closeFocus({ closeType, popup, trigger, openedByKeyboard, home }: CloseFocusInput): boolean {
  if (!isLeft(popup, trigger)) return false;
  if (openedByKeyboard && closeType === 'keyboard') return true;
  return focusHomeOnClose(popup, home, trigger);
}
