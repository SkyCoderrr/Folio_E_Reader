/**
 * The reader's bars, which are drawn over the text: the one place where the code says how high they
 * are. The style sheets say it once as well (--titlebar-h, --reader-footer-h; bars.test.ts compares).
 */
export const READER_BAR_PX = 40;
export const READER_FOOTER_PX = 48;
export const READER_BARS_PX = READER_BAR_PX + READER_FOOTER_PX;

/** Space kept above the first line of the book and the target of a jump: the vertical margin, and never less than the top bar. */
export function startInset(marginYPx: number): number {
  return Math.round(Math.max(READER_BAR_PX, marginYPx));
}
/** Space below the last line of the book. The bars can stay, and there is nothing further to scroll to. */
export function endInset(marginYPx: number): number {
  return Math.round(Math.max(READER_FOOTER_PX, marginYPx));
}

/** Room above and below the text of a page. */
export interface PageRoom {
  top: number;
  bottom: number;
}
/**
 * A page cannot be scrolled out from under a bar. While the reader keeps the bars visible
 * (chrome.pinned) every page has room for them; otherwise its margins are what was chosen. Bars that
 * only come up for a moment, or stay with an open panel, move no text.
 */
export function pageRoom(marginYPx: number, barsKept: boolean): PageRoom {
  return barsKept
    ? { top: startInset(marginYPx), bottom: endInset(marginYPx) }
    : { top: marginYPx, bottom: marginYPx };
}
