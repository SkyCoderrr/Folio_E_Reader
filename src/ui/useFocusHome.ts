import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { overlays } from '../state/overlayStore';
import { addScreen, giveBack, giveKeyboard, nobodyHasFocus, origin, type Origin, type Screen } from './focusHome';

/**
 * Declares where the focus of this screen belongs, and keeps it from being left on <body>, where the
 * arrow keys do nothing. The focused control can go with what it did (Clear search, the last book of
 * a filter), and a press on an empty part of the screen drops the focus. So after every update of the
 * screen, when an overlay closes, and when a press or the focus itself ends, focus that nobody holds
 * goes `home`, or on to a note that is being written. (null: not there yet.)
 */
export function useFocusHome(home: Screen['home'], reading = false): void {
  const latest = useRef(home);
  const check = useRef(() => {});
  useLayoutEffect(() => {
    latest.current = home;
  });
  useLayoutEffect(() => addScreen({ home: () => latest.current(), reading }), [reading]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    check.current = () => {
      clearTimeout(timer);
      // Later: a focus that moves is nowhere for a moment, and what opens takes it in a moment.
      timer = setTimeout(() => {
        if (nobodyHasFocus() && !overlays.has('modal') && !overlays.has('popover')) giveKeyboard();
      });
    };
    const again = () => check.current();
    const stop = overlays.subscribe(again);
    window.addEventListener('pointerup', again);
    window.addEventListener('focusout', again);
    return () => {
      stop();
      window.removeEventListener('pointerup', again);
      window.removeEventListener('focusout', again);
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => check.current());
}

/** For a screen that covers another one while `open`: what had the focus there gets it back. */
export function useGiveBack(open: boolean, screen: RefObject<HTMLElement | null>): void {
  const from = useRef<Origin | null>(null);
  useLayoutEffect(() => {
    if (open) from.current = origin();
  }, [open]);
  // After the change of the page: until then the other screen is inert.
  useEffect(() => {
    const own = screen.current;
    if (open) return () => giveBack(from.current, (el) => !!own?.contains(el));
  }, [open, screen]);
}
