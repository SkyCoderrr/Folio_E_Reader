import { useEffect } from 'react';

/**
 * `data-touch` on the page while a finger is what the user points with: TitleBar.module.css then makes
 * the bar a native drag region, the only way to move the window by touch. With a mouse it must not
 * be one, and on a laptop with a touch screen the media queries cannot tell which is in use. So a
 * touch screen counts as in use until a mouse moves, and again from the next touch on.
 */
export function useTouchTitleBar(): void {
  useEffect(() => {
    const page = document.documentElement;
    const set = (touch: boolean) => page.toggleAttribute('data-touch', touch);
    const seen = (e: PointerEvent) => set(e.pointerType === 'touch');
    set(window.matchMedia?.('(any-pointer: coarse)').matches ?? false);
    window.addEventListener('pointerdown', seen, true);
    window.addEventListener('pointermove', seen, true);
    return () => {
      window.removeEventListener('pointerdown', seen, true);
      window.removeEventListener('pointermove', seen, true);
      set(false);
    };
  }, []);
}
