/** Where something small goes that belongs to a passage and must not cover it. */

/** A rectangle in the app window. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface Spot {
  left: number;
  top: number;
  /** Of the passage. 'over': on it, where there is no room beside it. */
  side: 'above' | 'below' | 'right' | 'left' | 'over';
}

/**
 * What can be seen of a section: the box its frame stands in cuts off the columns of other pages,
 * the reading surface what is scrolled away.
 */
export function pageBox(surface: HTMLElement, iframe: HTMLIFrameElement): Box {
  const page = surface.getBoundingClientRect();
  const box = (iframe.parentElement ?? surface).getBoundingClientRect();
  return {
    left: Math.max(page.left, box.left),
    top: Math.max(page.top, box.top),
    right: Math.min(page.right, box.right),
    bottom: Math.min(page.bottom, box.bottom),
  };
}

const GAP_PX = 10;
/** Between the thing and a line of the passage, at the least. */
const AIR_PX = 4;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/**
 * Above the first line of the passage, else below the last, else beside it. Null when there is no
 * room anywhere (a whole page is selected). `lines` are its lines on screen, in reading order; with
 * two pages they can stand in two columns.
 */
export function placeBeside(
  lines: readonly Box[],
  { width, height }: { width: number; height: number },
  area: Box,
): Spot | null {
  const first = lines[0];
  const last = lines.at(-1);
  if (!first || !last) return null;
  const centred = (line: Box) =>
    clamp((line.left + line.right - width) / 2, area.left, area.right - width);
  const level = clamp(last.bottom - height, area.top, area.bottom - height);
  const spots: Spot[] = [
    { side: 'above', left: centred(first), top: first.top - GAP_PX - height },
    { side: 'below', left: centred(last), top: last.bottom + GAP_PX },
    { side: 'right', left: Math.max(...lines.map((l) => l.right)) + GAP_PX, top: level },
    { side: 'left', left: Math.min(...lines.map((l) => l.left)) - GAP_PX - width, top: level },
  ];
  const fits = ({ left, top }: Spot) =>
    left >= area.left &&
    top >= area.top &&
    left + width <= area.right &&
    top + height <= area.bottom &&
    lines.every(
      (l) =>
        left + width + AIR_PX <= l.left ||
        left - AIR_PX >= l.right ||
        top + height + AIR_PX <= l.top ||
        top - AIR_PX >= l.bottom,
    );
  return spots.find(fits) ?? null;
}

/**
 * Where it goes when the passage fills the page: just above the point that was clicked, or, where
 * there was no click, at the lower edge, over the end of the passage. It is always to be seen.
 */
export function placeOver(
  at: { x: number; y: number } | null,
  { width, height }: { width: number; height: number },
  area: Box,
): Spot {
  const x = at ? at.x : (area.left + area.right) / 2;
  const top = at ? at.y - 2 * GAP_PX - height : area.bottom - height;
  return {
    side: 'over',
    left: clamp(x - width / 2, area.left, area.right - width),
    top: clamp(top, area.top, area.bottom - height),
  };
}
