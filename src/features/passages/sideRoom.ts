import { spreadGeometry } from '../../engine/renderers/paged/pagedMath';

export interface PageLayout {
  /** Width of the reading surface: the window without the panels that push the text aside. */
  width: number;
  /** Pages actually shown. */
  pages: 1 | 2;
  pageGapPx: number;
  marginXPx: number;
  maxLineWidthPx: number | null;
}

const WIDEST = 360;
/** Fewer than a dozen Chinese characters on a line are not worth reading. */
const NARROWEST = 208;
/** From the text, and from the edge of the page. */
export const CARD_GAP_PX = 24;
export const CARD_EDGE_PX = 16;

/**
 * How wide a card beside the text can be; null when there is no room. It stands in the margin the
 * reader has chosen: the text never moves or gets narrower for it.
 */
export function cardWidth({
  width,
  pages,
  pageGapPx,
  marginXPx,
  maxLineWidthPx,
}: PageLayout): number | null {
  const text = spreadGeometry({
    viewportW: width,
    viewportH: 1000,
    gapPx: pageGapPx,
    marginXPx,
    marginYPx: 0,
    maxLineWidthPx,
    cols: pages,
  });
  const free = width - (text.frameLeft + text.frameW) - CARD_GAP_PX - CARD_EDGE_PX;
  return free < NARROWEST ? null : Math.min(WIDEST, Math.floor(free));
}
