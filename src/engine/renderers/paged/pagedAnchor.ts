/**
 * Reading position in paged flow (ADR-004, ADR-005). The locator is the first visible character or
 * picture of the view: the top of its left page (column) (PRD §9.4). A target character is shown by moving
 * the strip so that its column is the left page.
 */
import { caretAt, mediaOf, rangeAtOffset, rangeBefore, sideOf, type SectionText } from '../flow/sectionText';
import { columnOfBox, columnOfX, pagedKey, type PagedGeometry } from './pagedMath';

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

interface Start {
  x: number;
  y: number;
  /** Right edge of the box that starts here. */
  right: number;
}

const startOf = (r: DOMRect): Start => ({ x: r.left, y: r.top, right: r.right });

function firstRect(list: DOMRectList): DOMRect | null {
  for (let i = 0; i < list.length; i++) {
    const r = list[i]!;
    if (r.height > 0) return r;
  }
  return null;
}

/** Document point (left, top) where a range starts; null when it has no box. */
export function rangePoint(range: Range): Start | null {
  const direct = firstRect(range.getClientRects());
  if (direct) return startOf(direct);
  const c = range.startContainer;
  const o = range.startOffset;
  const r2 = range.cloneRange();
  if (c.nodeType === TEXT_NODE) {
    const len = (c as Text).data.length;
    if (o < len) r2.setEnd(c, o + 1);
    else if (o > 0) r2.setStart(c, o - 1);
    const r = firstRect(r2.getClientRects());
    if (r) return startOf(r);
  } else {
    const child = c.childNodes[o] ?? c;
    if (child.nodeType === ELEMENT_NODE) return elementPoint(child as Element);
    r2.selectNodeContents(child);
    const r = firstRect(r2.getClientRects());
    if (r) return startOf(r);
  }
  const el = c.nodeType === ELEMENT_NODE ? (c as Element) : c.parentElement;
  return el ? elementPoint(el) : null;
}

/** First fragment of an element (a block split across columns has one rect per column). */
export function elementPoint(el: Element): Start {
  return startOf(firstRect(el.getClientRects()) ?? el.getBoundingClientRect());
}

/** Column (page) holding a range or element in a section document; null when it has no box. */
export function columnOfTarget(target: Range | Element, g: Pick<PagedGeometry, 'pitch' | 'textW'>): number | null {
  const p = 'nodeType' in target ? elementPoint(target) : rangePoint(target);
  if (!p) return null;
  return columnOfBox({ left: p.x, right: p.right }, g);
}

/**
 * What column `col` starts with. A page that shows a picture first is at that picture, as in scroll
 * flow: its text, if it has any, is further down or on a later page, and would name another place.
 */
export function firstVisibleInColumn(
  doc: Document,
  t: SectionText,
  col: number,
  g: PagedGeometry,
  lineH: number,
  emPx: number,
): Range {
  const text = firstTextInColumn(doc, t, col, g, lineH, emPx);
  const at = rangePoint(text);
  const here = at !== null && columnOfX(at.x, g) === col;
  const textY = here ? at.y : Infinity;
  // Text at the very top; before the first text of the section even a small ornament counts.
  if (textY <= 1.5 * lineH && col > 0) return text;
  const picture = mediaOf(doc).find((el) => {
    const p = elementPoint(el);
    return columnOfBox({ left: p.x, right: p.right }, g) === col && (p.y < textY || (here && sideOf(text, el) < 0));
  });
  return picture ? rangeBefore(picture) : text;
}

/**
 * First visible character of column `col`: caret hit-test at its top (cheap, exact); bisection on
 * the column key otherwise (image, blank column top, short last page).
 */
function firstTextInColumn(
  doc: Document,
  t: SectionText,
  col: number,
  g: PagedGeometry,
  lineH: number,
  emPx: number,
): Range {
  const x0 = col * g.pitch;
  const probeY = 0.5 * lineH;
  const caret = caretAt(doc, x0 + Math.min(emPx, g.textW / 2), probeY);
  if (caret && caret.node.nodeType === TEXT_NODE) {
    const r = doc.createRange();
    r.setStart(caret.node, Math.min(caret.offset, (caret.node as Text).data.length));
    r.collapse(true);
    const p = rangePoint(r);
    if (p && columnOfX(p.x, g) === col && p.y <= probeY + 3 * lineH) return columnStart(t, r, col, g);
  }
  return bisectByKey(doc, t, pagedKey(x0, 0, g), (x, y) => pagedKey(x, y, g));
}

/**
 * The caret is taken a little way into the line, clear of the page edge, so it can stand behind the
 * first letters: walk back to the first character of the column (also out of the text node, which a
 * drop cap or an inline tag ends).
 */
function columnStart(t: SectionText, caret: Range, col: number, g: PagedGeometry): Range {
  const at = t.nodes.indexOf(caret.startContainer as Text);
  const r = caret.cloneRange();
  const out = caret.cloneRange();
  for (let i = at; i >= 0; i--) {
    const node = t.nodes[i]!;
    for (let k = i === at ? caret.startOffset : node.data.length; k > 0; ) {
      const end = k--;
      if (!/\S/.test(node.data[k]!)) continue;
      // Both halves of a character outside the basic plane.
      if (k > 0 && /[\uDC00-\uDFFF]/.test(node.data[k]!)) k--;
      r.setStart(node, k);
      r.setEnd(node, end);
      const box = firstRect(r.getClientRects());
      if (!box) continue; // hidden text
      if (columnOfBox(box, g) !== col) return out;
      out.setStart(node, k);
      out.collapse(true);
    }
  }
  return out;
}

/** Monotonic reading-order key of a point in a section document (paged: column, then y). */
export type PointKey = (x: number, y: number) => number;

/** Reading key of the first (or, with `last`, the greatest) non-empty rect, at its vertical centre. */
function keyOf(rects: DOMRectList, key: PointKey, last: boolean): number {
  let out = -Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    if (r.height <= 0) continue;
    const k = key(r.left, (r.top + r.bottom) / 2);
    if (!last) return k;
    out = Math.max(out, k);
  }
  return out;
}

/**
 * First character whose reading key is greater than `target`: bisection over inked text nodes,
 * then over the characters of the node found. Also used by the paginator (paged/pagedAnchor.ts).
 */
export function bisectByKey(doc: Document, t: SectionText, target: number, key: PointKey): Range {
  const inked = (t.inked ??= t.nodes.flatMap((n, i) => (/\S/.test(n.data) ? [i] : [])));
  const r = doc.createRange();
  const endKey = (i: number): number => {
    r.selectNodeContents(t.nodes[i]!);
    return keyOf(r.getClientRects(), key, true);
  };
  let lo = 0;
  let hi = inked.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (endKey(inked[mid]!) > target) hi = mid;
    else lo = mid + 1;
  }
  if (lo >= inked.length) return rangeAtOffset(doc, t, t.total);
  const node = t.nodes[inked[lo]!]!;
  const charKey = (k: number): number => {
    r.setStart(node, k);
    r.setEnd(node, k + 1);
    return keyOf(r.getClientRects(), key, false);
  };
  let a = 0;
  let b = node.data.length - 1;
  while (a < b) {
    const mid = (a + b) >> 1;
    if (charKey(mid) > target) b = mid;
    else a = mid + 1;
  }
  const out = doc.createRange();
  out.setStart(node, Math.max(0, a));
  out.collapse(true);
  return out;
}
