import { useEffect, useRef } from 'react';

/**
 * A press inside a book page never reaches the app document; its frame reports it as a bubbling
 * `reader-pointer-down` (sectionFrame.ts). While `active`, such a press closes the popup and is
 * consumed, so it does not also turn a page or follow a link.
 */
export function useBookPress(active: boolean, onPress: () => void): void {
  const latest = useRef(onPress);
  useEffect(() => {
    latest.current = onPress;
  });
  useEffect(() => {
    if (!active) return;
    const press = (e: Event) => {
      (e as CustomEvent<{ consumed: boolean }>).detail.consumed = true;
      latest.current();
    };
    window.addEventListener('reader-pointer-down', press);
    return () => window.removeEventListener('reader-pointer-down', press);
  }, [active]);
}
