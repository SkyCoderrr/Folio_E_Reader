import { useEffect, useRef } from 'react';
import { here } from '../state/navigation';
import { overlays } from '../state/overlayStore';

/**
 * Focus is never left on <body>, where the arrow keys do nothing. The focused control can go with
 * what it did (Clear search, the last book of a filter, a shelf card whose book was removed) or
 * while a dialog that would return to it is open; a press on an empty part of the screen drops it.
 * So after every update of the screen, when an overlay closes, and when a press or the focus itself
 * ends, focus that nobody holds goes `home`.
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
        if (overlays.covering() || here() === 'settings' || (at && at !== document.body)) return;
        homeRef.current()?.focus({ preventScroll: true });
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
  useEffect(() => {
    homeRef.current = home;
    check.current();
  });
}
