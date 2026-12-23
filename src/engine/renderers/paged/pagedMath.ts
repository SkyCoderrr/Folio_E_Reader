/**
 * Pure geometry and paging logic for PaginatorRenderer (PRD FR-LM-3, §10.4 step 6; ADR-004, ADR-005).
 *
 * Each section is ONE iframe whose root is a horizontal multicol container of fixed height:
 *   width = frameW (one page: textW; two pages: 2·textW + colGap) · height = textH
 *   column-count = cols · column-width = textW · column-gap = colGap · column-fill: auto
 * so the browser paginates the section into columns of exactly textW × textH; overflow columns
 * continue to the right with a constant pitch (textW + colGap). Column c spans document
 * x ∈ [c·pitch, c·pitch + textW]. A page is one column.
 *
 * ADR-005: the iframes of the mounted sections sit end to end as one strip of columns (see
 * stripMath.ts) and the view shows `cols` consecutive columns. A page turn moves the strip by one
 * pitch with a short transform-only ease-out; two pages per view advance ONE page per step.
 */
import type { PageRoom } from '../bars';
import { MIN_COLUMN_PX } from '../flow/flowMath';

/** Two pages (or one) side by side across the viewport: the spread the filmstrip shows. */
export interface SpreadInput {
  viewportW: number;
  viewportH: number;
  /** layout.pageGap: desk gutter between the two pages. */
  gapPx: number;
  marginXPx: number;
  /** Room above and below the text (pageRoom). */
  room: PageRoom;
  /** null = fill the page. */
  maxLineWidthPx: number | null;
  /**
   * Pages per row: 2 (default), or 1 for the narrow-window fallback (viewport narrower than
   * layout.minSpreadWidthPx): one page as wide as the viewport per row.
   */
  cols?: 1 | 2;
}

export interface SpreadGeometry {
  /** Pages (text columns) per row: 2, or 1 in the narrow-window fallback. */
  cols: 1 | 2;
  /** Row pitch = page height = viewport height (integer px). */
  rowH: number;
  /** Fixed page height; row pitch additionally includes the desk gap. */
  pageH: number;
  pageW: number;
  gapPx: number;
  /** x of the left page's left edge in the scroller (centres the spread when W − gap is odd). */
  spreadLeft: number;
  /** Text column width inside each page (= multicol column width). */
  textW: number;
  /** Horizontal inset of the text column inside its page. */
  pageInset: number;
  /** Space between the two text columns = right inset + gap + left inset. */
  colGap: number;
  /** Room above the text, clamped with that below so at least one line's worth of text height remains. */
  textTop: number;
  /** Text height of one page (= multicol column-height). */
  textH: number;
  /** Section iframe: x in the scroller, and width (both text columns plus the gutter). */
  frameLeft: number;
  frameW: number;
}

/** Smallest text height we lay out; below this the vertical margins shrink. */
export const MIN_TEXT_H = 48;

export function spreadGeometry(i: SpreadInput): SpreadGeometry {
  const W = Math.max(0, Math.floor(i.viewportW));
  const pageH = Math.max(1, Math.floor(i.viewportH));
  const cols = i.cols === 1 ? 1 : 2;
  const gapPx = Math.max(0, Math.round(i.gapPx));
  const rowH = pageH + gapPx;
  const pageW = cols === 2 ? Math.max(1, Math.floor((W - gapPx) / 2)) : Math.max(1, W);
  const spreadW = cols === 2 ? 2 * pageW + gapPx : pageW;
  const spreadLeft = Math.max(0, Math.floor((W - spreadW) / 2));
  const avail = Math.max(0, pageW - 2 * Math.max(0, i.marginXPx));
  const capped = i.maxLineWidthPx && i.maxLineWidthPx > 0 ? Math.min(avail, i.maxLineWidthPx) : avail;
  const textW = Math.floor(Math.min(pageW, Math.max(Math.min(pageW, MIN_COLUMN_PX), capped)));
  const pageInset = Math.floor((pageW - textW) / 2);
  const colGap = cols === 2 ? pageW - textW + gapPx : 0;
  const top = Math.max(0, Math.round(i.room.top));
  const bottom = Math.max(0, Math.round(i.room.bottom));
  const spare = pageH - Math.min(pageH, MIN_TEXT_H);
  const shrink = Math.min(1, spare / Math.max(1, top + bottom));
  const textTop = Math.floor(top * shrink);
  const textH = pageH - textTop - Math.floor(bottom * shrink);
  return {
    cols,
    rowH,
    pageH,
    pageW,
    gapPx,
    spreadLeft,
    textW,
    pageInset,
    colGap,
    textTop,
    textH,
    frameLeft: spreadLeft + pageInset,
    frameW: cols * textW + (cols - 1) * colGap,
  };
}

/**
 * Narrow-window fallback (FR-LM-3, LM-04, LM-07): a requested two-page layout shows one page while
 * the reader viewport is narrower than layout.minSpreadWidthPx, and two again once it is wide
 * enough. Never returns 2 for a one-page request (two pages is opt-in only, FR-LM-0).
 */
export function effectivePages(requested: 1 | 2, viewportW: number, minSpreadWidthPx: number): 1 | 2 {
  if (requested !== 2) return 1;
  return viewportW >= Math.max(0, minSpreadWidthPx) ? 2 : 1;
}

/** settings layout.minSpreadWidthPx default (PRD §8.2). */
export const DEFAULT_MIN_SPREAD_WIDTH_PX = 1000;


export interface PagedInput {
  viewportW: number;
  viewportH: number;
  gapPx: number;
  marginXPx: number;
  /** Room above and below the text (pageRoom). */
  room: PageRoom;
  maxLineWidthPx: number | null;
  /** Effective pages per view (after the narrow-window fallback). */
  cols: 1 | 2;
  /** Reading line height in px. Given: the text box is a whole number of lines, centred (t24u). */
  lineHeightPx?: number;
}

export interface PagedGeometry extends SpreadGeometry {
  /** Distance between the left edges of consecutive columns. */
  pitch: number;
  /** Glyph overhang kept visible on each side of the text area (italic, hanging punctuation). */
  overhang: number;
  /** Clip box in the host: [clipLeft, clipLeft + clipW] × [textTop, textTop + textH]. */
  clipLeft: number;
  clipW: number;
}

/** Most overhang shown outside the text column (px). */
export const MAX_OVERHANG_PX = 32;

/**
 * How far content may hang out to the left of its column (negative text-indent or margin) and still
 * be read as part of it. One page: the gap between the columns is at least this wide, so a hanging
 * line start is never painted on the page before.
 */
export const HANG_PX = 96;

export function pagedGeometry(i: PagedInput): PagedGeometry {
  const g = spreadGeometry({ ...i, cols: i.cols });
  const overhang = Math.min(g.pageInset, MAX_OVERHANG_PX);
  // One page: only one column is ever visible, so the gap only has to keep the neighbours'
  // overhang and hanging lines out of the clip box. Two pages: it is fixed by the spread layout.
  const colGap = g.cols === 1 ? overhang + HANG_PX : g.colGap;
  // Whole lines only fit a page, so a text height that is not a multiple of the line height leaves
  // a strip below the last line (up to one line: an "empty bar at the bottom" on tall windows).
  // Trim the box to whole lines and give the remainder half to each margin.
  const { textTop, textH } = wholeLines(g.textTop, g.textH, i.lineHeightPx);
  const frameW = g.cols * g.textW + (g.cols - 1) * colGap;
  return {
    ...g,
    textTop,
    textH,
    colGap,
    frameW,
    pitch: g.textW + colGap,
    overhang,
    clipLeft: g.frameLeft - overhang,
    clipW: frameW + 2 * overhang,
  };
}

/** Trim `textH` to a whole number of lines; the leftover px move into the vertical margin (halved). */
export function wholeLines(textTop: number, textH: number, lineHeightPx: number | undefined): Pick<SpreadGeometry, 'textTop' | 'textH'> {
  const lh = lineHeightPx ?? 0;
  if (!(lh >= 8) || !(textH >= 2 * lh)) return { textTop, textH };
  const lines = Math.floor((textH + 1e-6) / lh);
  const fitted = Math.min(textH, Math.ceil(lines * lh - 1e-6));
  const spare = textH - fitted;
  return { textTop: textTop + Math.floor(spare / 2), textH: fitted };
}

type Columns = Pick<PagedGeometry, 'pitch' | 'textW'>;

/** The space that ends a line may stand this far outside its column on the right. */
const SPILL_PX = 24;

/**
 * Column of a document x (the left edge of a rect). The gap before a column belongs to it, but for
 * a narrow strip at its start: what begins there hangs out of the column to the left (negative
 * text-indent or margin). Counted with the column before, a last page of hanging lines was never
 * shown.
 */
export function columnOfX(x: number, g: Columns): number {
  if (!(g.pitch > 0)) return 0;
  const col = Math.floor((x + 1) / g.pitch); // + 1: rects start a fraction of a pixel early
  const gapStart = col * g.pitch + g.textW;
  const spill = Math.min(SPILL_PX, (g.pitch - g.textW) / 2);
  return Math.max(0, x + 1 > gapStart + spill && g.pitch > g.textW ? col + 1 : col);
}

/**
 * Column of a box. Two pages with small margins leave a gap narrower than a hanging line start: a
 * box that begins just before a column and lies mostly in it belongs to it.
 */
export function columnOfBox(r: { left: number; right: number }, g: Columns): number {
  const col = columnOfX(r.left, g);
  const next = (col + 1) * g.pitch;
  return next - r.left <= HANG_PX && (r.left + r.right) / 2 > next ? col + 1 : col;
}

/** Reading-order key in a paged document: column, then y within the column. Monotonic. */
export function pagedKey(x: number, y: number, g: Pick<PagedGeometry, 'pitch' | 'textW' | 'textH'>): number {
  return columnOfX(x, g) * Math.max(1, g.textH) + Math.max(0, y);
}

/**
 * Iframe width holding every column of a section: exactly its strip length, so it ends where the
 * next section's iframe starts and never covers it (the multicol root keeps its own CSS width).
 */
export function stripFrameWidth(columns: number, g: Pick<PagedGeometry, 'pitch'>): number {
  return Math.max(1, columns) * g.pitch;
}

/** One page step (ADR-005): ease-out duration, ms. */
export const STEP_MS = 180;

/** Tap zones (touch): left third = previous, right third = next, middle = nothing. */
export function tapZone(x: number, left: number, width: number): -1 | 0 | 1 {
  if (!(width > 0)) return 0;
  const t = (x - left) / width;
  if (t < 1 / 3) return -1;
  if (t > 2 / 3) return 1;
  return 0;
}

/** Narrowest click zone at each side: with small margins it reaches into the text column. */
export const MIN_MARGIN_ZONE_PX = 48;
/** At the very edge of the window a click always turns the page, even where there is no margin. */
export const EDGE_STRIP_PX = 14;

/**
 * Click zones (LM-03) for a mouse or pen: the margins beside the text, where nothing can be
 * selected. A click on text belongs to the text (select a word, follow a link, clear a selection);
 * turning the page there lost the reader's place on every double-click. `x` is relative to the
 * reader's left edge. `onText`: the zone reaches into the text column here (small margins), so the
 * caller must check that the click is not on a word. The outermost strip never counts as text.
 */
export function marginZone(
  x: number,
  width: number,
  g: Pick<PagedGeometry, 'frameLeft' | 'frameW'>,
): { dir: -1 | 0 | 1; onText: boolean } {
  const textRight = g.frameLeft + g.frameW;
  const min = Math.min(MIN_MARGIN_ZONE_PX, width / 3);
  const dir = x < Math.max(g.frameLeft, min) ? -1 : x >= Math.min(textRight, width - min) ? 1 : 0;
  const strip = Math.min(EDGE_STRIP_PX, width / 6);
  return { dir, onText: x >= Math.max(g.frameLeft, strip) && x < Math.min(textRight, width - strip) };
}

/** A swipe this fast (px/ms) at release is a flick: it turns the page at any length. */
const FLICK_PX_PER_MS = 0.3;
/** A slow swipe turns the page once it has moved this share of a page, or this far. */
const SWIPE_SHARE = 0.2;
const SWIPE_MAX_PX = 120;

/**
 * Page turn of a finished swipe: `dx` = finger travel, `velocity` = its speed at release (px/ms),
 * both positive to the right. A flick back against the travel takes the page back.
 */
export function swipeTurn(dx: number, velocity: number, pitch: number): -1 | 0 | 1 {
  const flick = Math.abs(velocity) >= FLICK_PX_PER_MS;
  if (dx === 0 || (flick && Math.sign(velocity) !== Math.sign(dx))) return 0;
  if (!flick && Math.abs(dx) < Math.min(SWIPE_MAX_PX, pitch * SWIPE_SHARE)) return 0;
  return dx < 0 ? 1 : -1;
}

/** Events closer together than this are one stream (touchpads send one per frame, 8-16 ms). */
const WHEEL_STREAM_GAP_MS = 40;
/** Smallest mouse-wheel notch: one line per notch on a 200 % display is 16.7 px. */
const WHEEL_NOTCH_MIN_PX = 16;

/**
 * A discrete wheel event, i.e. a mouse-wheel notch: one page each, at any notch size and cadence.
 * It is a line/page-mode delta, or a sizeable one after a pause.
 */
export function isWheelNotch(px: number, deltaMode: number, gapMs: number): boolean {
  return px !== 0 && (deltaMode !== 0 || (gapMs > WHEEL_STREAM_GAP_MS && Math.abs(px) >= WHEEL_NOTCH_MIN_PX));
}

/** Travel of one mouse-wheel notch (three lines). */
const WHEEL_NOTCH_PX = 100;
/** Smallest part of a notch a high-resolution wheel sends: an eighth, on a 200 % display. */
const WHEEL_PART_MIN_PX = 6;
/** Parts of a notch that may arrive merged into one event. */
const WHEEL_PARTS_MERGED = 4;

/** Greatest common step of two deltas; real ones carry rounding errors. */
function commonStep(a: number, b: number): number {
  while (b > 0.5) [a, b] = [b, a % b > b - 0.5 ? 0 : a % b];
  return a;
}

/**
 * Wheel → page turns, one page per gesture.
 *  - A mouse-wheel notch (isWheelNotch) turns a page at once, in either direction.
 *  - A stream (touchpad, free-spinning wheel) turns one page when its travel passes the threshold,
 *    then is ignored for as long as it lasts, inertia included. It ends with `quietMs` of quiet, a
 *    reversal, or a clear new push: the smoothed speed had died down to half its peak and then rose
 *    to more than twice its lowest (raw deltas are too noisy to compare).
 * A page turned by a notch locks the stream too: a touchpad swipe may start with one large event.
 * One late event in a locked stream (a dropped frame) is not a notch unless it is a clear push.
 *  - A high-resolution mouse wheel sends each notch as several small events, all multiples of one
 *    step, which a touchpad's rising and decaying deltas are not. There a pause ends the notch, and
 *    without pauses every notch's worth of travel is a page. Travel faster than separate notches
 *    could be (a free-spinning wheel) stays one gesture.
 */
export class WheelPager {
  #sum = 0;
  #last = -Infinity;
  /** Direction of the page turned by the running stream; 0 = the next travel may turn a page. */
  #locked: -1 | 0 | 1 = 0;
  /** The previous event arrived as part of a stream. */
  #streaming = false;
  #level = 0;
  #peak = 0;
  #low = 0;
  /** Common step and greatest of the deltas since the last quiet. */
  #unit = 0;
  #largest = 0;
  /** Travel since the last turn, and when it began. */
  #travel = 0;
  #since = 0;
  constructor(
    readonly thresholdPx = 40,
    readonly quietMs = 160,
  ) {}

  feed(delta: number, deltaMode: number, now: number): -1 | 0 | 1 {
    const px = deltaMode === 1 ? delta * 16 : deltaMode === 2 ? delta * this.thresholdPx : delta;
    const gap = now - this.#last;
    const dir = Math.sign(px) as -1 | 0 | 1;
    if (dir === 0) return 0;
    this.#last = now;
    if (gap > this.quietMs) this.reset();
    if (this.#isMouse(px, deltaMode) && dir === this.#locked) {
      if (this.#streaming && gap > WHEEL_STREAM_GAP_MS) this.#unlock();
      else if (this.#notchTravelled(Math.abs(px), now)) return this.#turn(dir, Math.abs(px), now);
    }
    const late = this.#streaming && deltaMode === 0 && dir === this.#locked && Math.abs(px) < 2 * this.#level;
    this.#streaming = gap <= WHEEL_STREAM_GAP_MS;
    if (!late && isWheelNotch(px, deltaMode, gap)) return this.#turn(dir, Math.abs(px), now);
    if (dir === this.#locked) {
      if (!this.#newPush(Math.abs(px))) return 0;
      this.#unlock();
    }
    if (dir !== Math.sign(this.#sum)) this.#sum = 0;
    this.#sum += px;
    return Math.abs(this.#sum) < this.thresholdPx ? 0 : this.#turn(dir, Math.abs(px), now);
  }

  reset(): void {
    this.#unlock();
    this.#streaming = false;
    this.#unit = this.#largest = 0;
  }

  #unlock(): void {
    this.#sum = 0;
    this.#locked = 0;
  }

  /** Every delta so far, this one included, is a few whole parts of a notch. */
  #isMouse(px: number, deltaMode: number): boolean {
    const size = Math.abs(px);
    this.#unit = this.#unit === 0 ? size : commonStep(this.#unit, size);
    this.#largest = Math.max(this.#largest, size);
    return deltaMode === 0 && this.#unit >= WHEEL_PART_MIN_PX && this.#largest < (WHEEL_PARTS_MERGED + 0.5) * this.#unit;
  }

  /** A whole further notch went by, no faster than separate notches are told apart. */
  #notchTravelled(px: number, now: number): boolean {
    this.#travel += px;
    if (this.#travel < WHEEL_NOTCH_PX - 0.5) return false;
    const steady = now - this.#since > WHEEL_STREAM_GAP_MS;
    this.#travel = 0;
    this.#since = now;
    return steady;
  }

  #turn(dir: 1 | -1, px: number, now: number): 1 | -1 {
    this.#sum = 0;
    this.#travel = 0;
    this.#since = now;
    this.#locked = dir;
    this.#level = this.#peak = this.#low = px;
    return dir;
  }

  #newPush(px: number): boolean {
    this.#level += (px - this.#level) * 0.35;
    if (this.#level > this.#peak) this.#peak = this.#low = this.#level;
    this.#low = Math.min(this.#low, this.#level);
    return this.#low < this.#peak / 2 && this.#level > Math.max(WHEEL_NOTCH_MIN_PX, 2 * this.#low);
  }
}
