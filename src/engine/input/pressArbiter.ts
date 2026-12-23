/** A press on the reading area, as the reader's frame hears of it. */
export interface SurfacePress {
  button: number;
  shiftKey: boolean;
  touch: boolean;
  /** Where, in the app window. */
  x: number;
  y: number;
  /**
   * What of the press is used up, set by whoever hears of it: all of it, or only its click (no page
   * turn and no link, but the text can still be selected).
   */
  consumed: 'press' | 'click' | false;
  /** Once a used up press has ended with its click (not when it was dragged away or cancelled). */
  clicked?: () => void;
}
export const SURFACE_PRESS = 'reader-pointer-down';

/**
 * Tells the reader's frame of a press on the reading area, with any button: on the page's margin (the
 * app's own document) or inside a book iframe, whose events never reach that document. Both come as
 * the same bubbling event from `from`. If the press was used up to close something, the rest of it is
 * consumed; a right press still opens its menu.
 */
export function reportPress(e: PointerEvent, from: Element, within: EventTarget): SurfacePress {
  const frame = from.localName === 'iframe' ? from.getBoundingClientRect() : { left: 0, top: 0 };
  const press: SurfacePress = {
    button: e.button,
    shiftKey: e.shiftKey,
    touch: e.pointerType === 'touch',
    x: frame.left + e.clientX,
    y: frame.top + e.clientY,
    consumed: false,
  };
  from.dispatchEvent(new CustomEvent(SURFACE_PRESS, { bubbles: true, detail: press }));
  if (press.consumed && e.button === 0) consumePress(within, press.consumed, press.clicked);
  return press;
}

/**
 * PressArbiter (#12): consume the rest of one pointer press that has already been spoken for (it
 * closed a popover or panel), for exactly that press's lifetime: its mousedown default (selection,
 * focus) and its click (page turn, link) are cancelled, however long the press is held. The press
 * ends with its click, a pointercancel, or the next pointerdown; no timers.
 *
 * `target` is where the press happens: the host reading area, or a book iframe's window (a press
 * inside a book document never reaches the host document).
 */
export function consumePress(
  target: EventTarget,
  what: 'press' | 'click' = 'press',
  clicked?: () => void,
): void {
  const stop = (e: Event): void => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const end = (): void => {
    target.removeEventListener('mousedown', stop, true);
    target.removeEventListener('click', onClick, true);
    target.removeEventListener('pointercancel', end, true);
    target.removeEventListener('pointerdown', end, true);
  };
  const onClick = (e: Event): void => {
    stop(e);
    end();
    clicked?.();
  };
  if (what === 'press') target.addEventListener('mousedown', stop, true);
  target.addEventListener('click', onClick, true);
  target.addEventListener('pointercancel', end, true);
  // A later press (the click never came: released elsewhere, dragged) starts fresh. Added while
  // this press's pointerdown is being dispatched, it only sees the next one.
  target.addEventListener('pointerdown', end, true);
}
