import { useCallback, type RefCallback, type RefObject } from 'react';

/**
 * Marks a scrolling element with `data-more-above` and `data-more-below` while something is out of
 * sight there, so that its style can show that the content goes on. Returns the way to stop.
 */
export function watchScrollEdges(el: HTMLElement): () => void {
  const update = () => {
    el.toggleAttribute('data-more-above', el.scrollTop > 1);
    el.toggleAttribute('data-more-below', el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  };
  update();
  el.addEventListener('scroll', update, { passive: true });
  if (typeof ResizeObserver === 'undefined') return () => el.removeEventListener('scroll', update);
  // Its own size, and that of what is in it (a font that arrives, another text size).
  const sizes = new ResizeObserver(update);
  sizes.observe(el);
  for (const child of el.children) sizes.observe(child);
  return () => {
    el.removeEventListener('scroll', update);
    sizes.disconnect();
  };
}

/** The same as a ref, for an element that comes and goes; `ref` still holds the element. */
export function useScrollEdges<T extends HTMLElement>(ref: RefObject<T | null>): RefCallback<T> {
  return useCallback(
    (el: T | null) => {
      ref.current = el;
      const stop = el && watchScrollEdges(el);
      return () => {
        ref.current = null;
        stop?.();
      };
    },
    [ref],
  );
}
