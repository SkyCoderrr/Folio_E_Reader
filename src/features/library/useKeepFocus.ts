import { useEffect, useRef } from 'react';
import { overlays } from '../../state/overlayStore';

/**
 * Focus is never left on <body>, where the arrow keys do nothing. The focused control can go with
 * what it did (Clear search, the last book of a filter, a shelf card whose book was removed) or
 * while a dialog that would return to it is open. So after every update of the screen, and when an
 * overlay closes, focus that nobody holds goes `home`.
 */
export function useKeepFocus(home: () => HTMLElement | null | undefined): void {
  const homeRef = useRef(home);
  const check = useRef(() => {});
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    check.current = () => {
      clearTimeout(timer);
      // Later: a closing dialog or menu gives the focus back to its opener first.
      timer = setTimeout(() => {
        const at = document.activeElement;
        if (overlays.any() || (at && at !== document.body)) return;
        homeRef.current()?.focus({ preventScroll: true });
      });
    };
    const stop = overlays.subscribe(() => check.current());
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    homeRef.current = home;
    check.current();
  });
}
