/**
 * Where in a book page a popup belongs. The page moves under an open popup (wheel, touch, a jump,
 * a new text size), and a note can arrive after the reader has moved on, so popups keep a live
 * place instead of the coordinates of the click.
 */
import { useEffect, useRef } from 'react';

/** Viewport rectangle in the app window (not in the section iframe). */
export interface AnchorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface Place {
  /** Where it is now; null once its section is gone. */
  rect(): AnchorRect | null;
  /** Whether it is on the visible page. */
  shown(): boolean;
}

/** The element of the app window that shows the book page of `iframe`. */
export const surfaceOf = (iframe: HTMLIFrameElement): Element | null =>
  iframe.closest('[data-reading-surface]') ?? iframe.parentElement;

export function placeOf(el: Element, iframe: HTMLIFrameElement): Place {
  const surface = surfaceOf(iframe);
  const rect = () =>
    iframe.isConnected && el.isConnected && iframe.contentDocument === el.ownerDocument
      ? hostRect(el, iframe)
      : null;
  return {
    rect,
    shown() {
      const r = rect();
      const page = surface?.getBoundingClientRect();
      if (!r || !page) return false;
      const x = (r.left + r.right) / 2;
      const y = (r.top + r.bottom) / 2;
      return x >= page.left && x <= page.right && y >= page.top && y <= page.bottom;
    },
  };
}

/** Rectangle of an element of a book page in the app window (first line of a wrapped link). */
export function hostRect(el: Element, iframe: HTMLIFrameElement): AnchorRect {
  const frame = iframe.getBoundingClientRect();
  const r = el.getClientRects()[0] ?? el.getBoundingClientRect();
  return {
    left: frame.left + r.left,
    top: frame.top + r.top,
    right: frame.left + r.right,
    bottom: frame.top + r.bottom,
  };
}

/** Sub-pixel layout changes are not a move. */
const STILL_PX = 2;

/**
 * Calls `onMove` once `place` has left the spot it had when it was given. Watched per frame: a
 * page is moved by native scrolling, transforms, jumps and reflow, and no single event tells.
 */
export function useBookMove(place: Place | null, onMove: () => void): void {
  const latest = useRef(onMove);
  useEffect(() => {
    latest.current = onMove;
  });
  useEffect(() => {
    if (!place) return;
    const from = place.rect();
    let frame = 0;
    const look = () => {
      const now = place.rect();
      if (
        !from ||
        !now ||
        Math.abs(now.left - from.left) > STILL_PX ||
        Math.abs(now.top - from.top) > STILL_PX
      )
        latest.current();
      else frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [place]);
}
