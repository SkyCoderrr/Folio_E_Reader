/**
 * Fit what CSS alone cannot keep inside its column (paged flow). Columns sit side by side, so
 * anything wider than its column is painted over the next page. pagedCss.ts wraps code and long
 * words; this pass finds what is still too wide and marks it (the rules for the marks are in
 * pagedCss.ts):
 *  - tables: first drop fixed widths and nowrap, then scale the table down with its words intact,
 *    and only break inside words when it would become too small to read. No cell is ever cut off;
 *  - formulas: scaled down;
 *  - boxes and unwrapped lines wider than the page: limited to the column, and wrapped.
 * Only attributes and inline `zoom` are written, so text offsets and CFIs do not change.
 */
import { columnOfX, type PagedGeometry } from './pagedMath';

export const FIT_ATTR = 'data-er-fit';
export const SOLO_ATTR = 'data-er-solo';

/** Tables are not scaled below this while their words are whole. */
const MIN_WORD_SCALE = 0.6;
const SLACK_PX = 1;
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const SVG_NS = 'http://www.w3.org/2000/svg';

const isBlank = (n: Node): boolean =>
  n.nodeType === TEXT_NODE ? !/\S/.test((n as Text).data) : n.nodeType !== ELEMENT_NODE;

type Geometry = Pick<PagedGeometry, 'pitch' | 'textW'>;

/**
 * How much of `el` its column can show: 1 = it fits, 0.5 = it is twice as wide as the room it has.
 * Measured per fragment, because a table split over pages has one rect per column.
 */
function fitRatio(el: Element | Range, g: Geometry): number {
  let ratio = 1;
  const rects = el.getClientRects();
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    if (r.width <= 0) continue;
    const start = r.left - columnOfX(r.left + 1, g.pitch) * g.pitch;
    const room = g.textW - Math.max(0, start);
    if (r.width > room + SLACK_PX) ratio = Math.min(ratio, Math.max(0.05, room / r.width));
  }
  return ratio;
}

/** A `nowrap` block keeps its own width while its line runs on: only the text shows that. */
function hasLongLine(el: Element, g: Geometry, range: Range): boolean {
  let space = '';
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType !== TEXT_NODE || isBlank(n)) continue;
    space ||= el.ownerDocument.defaultView?.getComputedStyle(el).whiteSpace || 'normal';
    if (space !== 'nowrap' && space !== 'pre') return false;
    range.selectNodeContents(n);
    if (fitRatio(range, g) < 1) return true;
  }
  return false;
}

function scale(el: Element, ratio: number): void {
  // Rounded down: borders and cell padding do not shrink exactly in proportion.
  (el as HTMLElement).style.setProperty('zoom', String(Math.floor(ratio * 100) / 100), 'important');
}

function fitTable(table: Element, g: Geometry): void {
  if (fitRatio(table, g) === 1) return;
  table.setAttribute(FIT_ATTR, 'wrap');
  let ratio = fitRatio(table, g);
  if (ratio === 1) return;
  scale(table, Math.max(MIN_WORD_SCALE, ratio));
  if (ratio >= MIN_WORD_SCALE && fitRatio(table, g) === 1) return;
  table.setAttribute(FIT_ATTR, 'break');
  ratio = fitRatio(table, g);
  if (ratio < 1) scale(table, MIN_WORD_SCALE * ratio);
}

/**
 * Fit the wide content of a section. `reset`: the page or the style changed, so everything is
 * fitted from scratch; otherwise only what has become too wide since (late fonts and images).
 */
export function fitContent(doc: Document, g: Geometry, reset: boolean): void {
  const body = doc.body;
  if (!body) return;
  if (reset) {
    for (const el of Array.from(body.querySelectorAll(`[${FIT_ATTR}]`))) {
      el.removeAttribute(FIT_ATTR);
      (el as HTMLElement).style.removeProperty('zoom');
    }
  }
  const range = doc.createRange();
  const tooWide = (el: Element): boolean => fitRatio(el, g) < 1 || hasLongLine(el, g, range);
  // Read first, write after: each write would lay the section out again.
  const wide = Array.from(body.getElementsByTagName('*')).filter(
    (el) => !el.hasAttribute(FIT_ATTR) && (el.namespaceURI !== SVG_NS || el.localName === 'svg') && tooWide(el),
  );
  for (const el of wide) {
    if (el.parentElement?.closest(`table[${FIT_ATTR}], math`)) continue; // fitted with its parent
    const name = el.localName;
    if (name === 'table') fitTable(el, g);
    else if (el.closest('table')) continue; // the table grew with it and is in the list itself
    else if (tooWide(el)) {
      el.setAttribute(FIT_ATTR, 'box');
      if (name === 'math') scale(el, fitRatio(el, g));
    }
  }
}

/** Mark the images that are the only content of their block (once per document). */
export function markSoloImages(doc: Document): void {
  for (const img of Array.from(doc.querySelectorAll('body img, body svg'))) {
    if (img.parentElement?.closest('svg')) continue;
    const parent = img.parentNode;
    const alone = !!parent && Array.from(parent.childNodes).every((n) => n === img || isBlank(n));
    if (alone) img.setAttribute(SOLO_ATTR, '');
  }
}
