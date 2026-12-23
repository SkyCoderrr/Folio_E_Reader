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

/** What the right margin has room for. */
export type SideRoom =
  | {
      for: 'card';
      width: number;
      /** From the edge of the page. */
      right: number;
    }
  /** A narrow tab that opens the card over the text. */
  | { for: 'tab' }
  /** Nothing: the tab would lie on the text. */
  | { for: 'nothing' };

const WIDEST = 360;
/** Fewer than a dozen Chinese characters on a line are not worth reading. */
const NARROWEST = 208;
/** From the text: at least, and where there is room for more. Never more: it belongs to the page. */
const GAP_PX = 24;
const WIDE_GAP_PX = 56;
export const CARD_EDGE_PX = 16;
/** Width of the tab (reference.module.css), and the air between it and the text. */
export const TAB_PX = 24;
const TAB_GAP_PX = 4;

/**
 * Where a passage kept beside the text can be. It stands in the margin the reader has chosen: the
 * text never moves or gets narrower for it, and is never covered by what cannot be closed.
 */
export function sideRoom({
  width,
  pages,
  pageGapPx,
  marginXPx,
  maxLineWidthPx,
}: PageLayout): SideRoom {
  const text = spreadGeometry({
    viewportW: width,
    viewportH: 1000,
    gapPx: pageGapPx,
    marginXPx,
    room: { top: 0, bottom: 0 },
    maxLineWidthPx,
    cols: pages,
  });
  const margin = width - (text.frameLeft + text.frameW);
  const free = Math.floor(margin - GAP_PX - CARD_EDGE_PX);
  if (free < NARROWEST) return { for: margin < TAB_PX + TAB_GAP_PX ? 'nothing' : 'tab' };
  const card = Math.min(WIDEST, free);
  const gap = Math.min(WIDE_GAP_PX, GAP_PX + free - card);
  return { for: 'card', width: card, right: margin - gap - card };
}
