import { BOXES, FIT_ATTR, WIDE_ATTR } from './frameCss';

/** A box can hide another one behind it: how often to look again after narrowing some. */
const MAX_PASSES = 4;

/**
 * Bring back what the book's own widths push past the edge of the page, where it would be cut off
 * (flowFrameCss has the rules). Boxes are held to the column; a table that does not fit even at its
 * narrowest scrolls sideways in place. Everything else stays as the book has it: a narrower
 * max-width is kept, and a table that fits keeps its centring and its full width. Forces layout.
 */
export function fitWideContent(doc: Document): void {
  if (!doc.body) return;
  // Measured afresh each time, as the page may have become wider.
  const scrolled = new Map<Element, number>();
  for (const el of doc.querySelectorAll(`[${WIDE_ATTR}], [${FIT_ATTR}]`)) {
    if (el.scrollLeft) scrolled.set(el, el.scrollLeft);
    el.removeAttribute(WIDE_ATTR);
    el.removeAttribute(FIT_ATTR);
  }
  const root = doc.documentElement;
  const cutOff = (): boolean => root.scrollWidth > root.clientWidth + 1;
  for (let pass = 0; pass < MAX_PASSES && cutOff(); pass++) {
    const boxes = [...doc.body.querySelectorAll<HTMLElement>(BOXES)].filter(
      (el) => !el.hasAttribute(FIT_ATTR) && pastEdge(el) && el.offsetWidth > room(el) + 1 && !el.closest('table'),
    );
    if (!boxes.length) break;
    for (const el of boxes) el.setAttribute(FIT_ATTR, '');
  }
  if (!cutOff()) return;
  // A table inside a table scrolls with the one around it.
  const tables = [...doc.getElementsByTagName('table')].filter((t) => !t.parentElement?.closest('table') && pastEdge(t));
  for (const table of tables) {
    table.setAttribute(WIDE_ATTR, '');
    const left = scrolled.get(table);
    if (left) table.scrollLeft = left;
  }
}

function pastEdge(el: Element): boolean {
  const doc = el.ownerDocument;
  const r = el.getBoundingClientRect();
  if (r.right > doc.documentElement.clientWidth + 1) return true;
  return r.left < -1 && doc.defaultView?.getComputedStyle(el).direction === 'rtl';
}

/** Width of the parent's content box. */
function room(el: Element): number {
  const parent = el.parentElement!;
  const s = el.ownerDocument.defaultView?.getComputedStyle(parent);
  const padding = s ? (Number.parseFloat(s.paddingLeft) || 0) + (Number.parseFloat(s.paddingRight) || 0) : 0;
  return (parent.clientWidth || el.ownerDocument.body.clientWidth) - padding;
}
