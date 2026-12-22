import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';

/** Content width of an element, kept up to date. 0 until it is laid out. */
export function useWidth(ref: RefObject<HTMLElement | null>, mounted: boolean): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!mounted || !el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, mounted]);
  return width;
}

/** Rows kept on each side of the view, so a quick scroll does not show gaps: enough for book rows. */
const OVERSCAN = 4;
const FALLBACK_HEIGHT = 800; // no layout (tests)

/**
 * Which rows of a list of equal rows are near the view: [first, end). `list` starts anywhere inside
 * `scroller` (a shelf and a toolbar come first), so its place is measured, not assumed.
 */
export function useVirtualRows(
  scroller: RefObject<HTMLElement | null>,
  list: RefObject<HTMLElement | null>,
  rows: number,
  stride: number,
  overscan = OVERSCAN,
): [first: number, end: number] {
  const [range, setRange] = useState<[number, number]>([
    0,
    Math.ceil(FALLBACK_HEIGHT / stride) + overscan,
  ]);
  useEffect(() => {
    const box = scroller.current;
    const el = list.current;
    if (!box || !el) return;
    const measure = () => {
      const above = box.getBoundingClientRect().top - el.getBoundingClientRect().top;
      const height = box.clientHeight || FALLBACK_HEIGHT;
      const first = Math.max(0, Math.floor(above / stride) - overscan);
      const end = Math.max(first, Math.ceil((above + height) / stride) + overscan);
      setRange((r) => (r[0] === first && r[1] === end ? r : [first, end]));
    };
    measure();
    box.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(el);
    return () => {
      box.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, [scroller, list, rows, stride, overscan]);
  const first = Math.min(range[0], Math.max(0, rows - 1));
  return [first, Math.min(rows, Math.max(first + 1, range[1]))];
}
