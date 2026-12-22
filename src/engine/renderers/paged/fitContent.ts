/**
 * Fit what CSS alone cannot keep inside its column (paged flow). Columns sit side by side, so
 * anything wider than its column is painted over the next page. pagedCss.ts wraps code and long
 * words; this pass finds what is still too wide and marks it (the rules for the marks are in
 * pagedCss.ts):
 *  - tables: first drop fixed widths and nowrap, then scale the table down with its words intact,
 *    and only break inside words when it would become too small to read. No cell is ever cut off;
 *  - formulas: scaled down (measured by their content: a wide one runs out of its own box), and
 *    broken into lines between their terms when they would become too small to read;
 *  - boxes and unwrapped lines wider than the page: limited to the column, and wrapped.
 * Only attributes and inline `zoom` are written, so text offsets and CFIs do not change.
 */
import { columnOfBox, type PagedGeometry } from './pagedMath';

export const FIT_ATTR = 'data-er-fit';
export const SOLO_ATTR = 'data-er-solo';

/** Rows of a formula from its root down (not those inside a fraction, a root or a matrix)... */
const ROWS = ['math', 'math > semantics', 'math > mstyle'].flatMap((p) => [`${p} > mrow`, `${p} > mrow > mrow`]);
export const MATH_ROWS = [...ROWS, 'math > semantics', 'math > mstyle'].join(', ');
/** ...and what stands in them: a formula that is too long is broken into lines between these. */
export const MATH_TERMS = `:is(math, ${MATH_ROWS}) > :not(${MATH_ROWS}, annotation, annotation-xml)`;

/** Tables and formulas are not scaled below this while their words and lines are whole. */
const MIN_WHOLE_SCALE = 0.6;
const MIN_SCALE = 0.05;
const SLACK_PX = 1;
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const SVG_NS = 'http://www.w3.org/2000/svg';

const isBlank = (n: Node): boolean =>
  n.nodeType === TEXT_NODE ? !/\S/.test((n as Text).data) : n.nodeType !== ELEMENT_NODE;

type Geometry = Pick<PagedGeometry, 'pitch' | 'textW'>;

type Box = Pick<DOMRect, 'left' | 'right' | 'width'>;

/**
 * How much of a box its column can show: 1 = it fits, 0.5 = it is twice as wide as the room it has.
 * What hangs out to the left (negative margin or indent) takes no room.
 */
function boxRatio(r: Box, g: Geometry): number {
  if (r.width <= 0) return 1;
  const col = columnOfBox(r, g) * g.pitch;
  if (r.right <= col + g.textW + SLACK_PX) return 1;
  return Math.max(MIN_SCALE, (g.textW - Math.max(0, r.left - col)) / r.width);
}

/** Per fragment, because a table split over pages has one rect per column. */
function fitRatio(el: Element | Range, g: Geometry): number {
  let ratio = 1;
  const rects = el.getClientRects();
  for (let i = 0; i < rects.length; i++) ratio = Math.min(ratio, boxRatio(rects[i]!, g));
  return ratio;
}

/** A formula never breaks, and its own box stays as wide as the column while its content runs on. */
function mathRatio(math: Element, g: Geometry): number {
  const box = math.getBoundingClientRect();
  let { left, right } = box;
  for (const part of Array.from(math.children)) {
    const r = part.getBoundingClientRect();
    if (r.width <= 0) continue;
    left = Math.min(left, r.left);
    right = Math.max(right, r.right);
  }
  const width = right - left;
  // Centred content that is too wide may stand out on both sides: its width counts, too.
  return Math.min(boxRatio({ left: Math.max(left, box.left), right, width }, g), width > g.textW + SLACK_PX ? g.textW / width : 1);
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

/** Returns the scale that was set. */
function scale(el: Element, ratio: number): number {
  // Rounded down: borders and cell padding do not shrink exactly in proportion.
  const zoom = Math.max(MIN_SCALE, Math.floor(ratio * 100) / 100);
  (el as HTMLElement).style.setProperty('zoom', String(zoom), 'important');
  return zoom;
}

function fitTable(table: Element, g: Geometry): void {
  if (fitRatio(table, g) === 1) return;
  table.setAttribute(FIT_ATTR, 'wrap');
  let ratio = fitRatio(table, g);
  if (ratio === 1) return;
  if (Array.from(table.getClientRects()).every((r) => r.width <= g.textW + SLACK_PX)) {
    // Not a wide table, only pushed aside by a margin: never made small for that.
    scale(table, Math.max(MIN_WHOLE_SCALE, ratio));
    return;
  }
  scale(table, Math.max(MIN_WHOLE_SCALE, ratio));
  if (ratio >= MIN_WHOLE_SCALE && fitRatio(table, g) === 1) return;
  table.setAttribute(FIT_ATTR, 'break');
  ratio = fitRatio(table, g);
  if (ratio < 1) scale(table, MIN_WHOLE_SCALE * ratio);
}

/** Lines of a broken formula fit by themselves; one of its terms may still be too wide. */
function brokenMathRatio(math: Element, g: Geometry): number {
  return Math.min(1, ...Array.from(math.querySelectorAll(MATH_TERMS), (term) => fitRatio(term, g)));
}

function fitMath(math: Element, g: Geometry): void {
  let measure = mathRatio;
  let ratio = measure(math, g);
  if (ratio === 1) return;
  math.setAttribute(FIT_ATTR, 'wrap');
  if (ratio < MIN_WHOLE_SCALE) {
    math.setAttribute(FIT_ATTR, 'break');
    measure = brokenMathRatio;
    ratio = measure(math, g);
  }
  // More than once: at another size the parts of a formula do not shrink exactly in proportion.
  for (let i = 0, zoom = 1; i < 3 && ratio < 1; i++) {
    zoom = scale(math, zoom * ratio);
    ratio = measure(math, g);
  }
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
  const tooWide = (el: Element): boolean =>
    el.localName === 'math' ? mathRatio(el, g) < 1 : fitRatio(el, g) < 1 || hasLongLine(el, g, range);
  // Read first, write after: each write would lay the section out again.
  const wide = Array.from(body.getElementsByTagName('*')).filter(
    (el) => !el.hasAttribute(FIT_ATTR) && (el.namespaceURI !== SVG_NS || el.localName === 'svg') && tooWide(el),
  );
  // Formulas first: a table is only as wide as the formula in it.
  wide.sort((a, b) => Number(b.localName === 'math') - Number(a.localName === 'math'));
  for (const el of wide) {
    if (el.parentElement?.closest(`table[${FIT_ATTR}], math`)) continue; // fitted with its parent
    const name = el.localName;
    if (name === 'table') fitTable(el, g);
    else if (name === 'math') fitMath(el, g);
    else if (el.closest('table')) continue; // the table grew with it and is in the list itself
    else if (tooWide(el)) el.setAttribute(FIT_ATTR, 'box');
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
