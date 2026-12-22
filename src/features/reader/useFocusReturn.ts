import { useLayoutEffect, type RefObject } from 'react';

/**
 * For small controls that come and go over the text: if one disappears while it has the focus, the
 * text gets the keyboard instead of nobody.
 */
export function useFocusReturn(
  ref: RefObject<HTMLElement | null>,
  home: () => HTMLElement | null,
): void {
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el?.contains(document.activeElement)) home()?.focus({ preventScroll: true });
    };
  }, [ref, home]);
}
