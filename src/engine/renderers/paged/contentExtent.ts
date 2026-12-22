/**
 * How many pages a section really fills. The bounding box of its body is not enough: trailing empty
 * paragraphs, the line box under a full-height image and other blank boxes reach into one more
 * column and showed as an empty page. Counted here is ink: text, media, and boxes with a visible
 * border, background image or generated content.
 */
import { columnOfBox, columnOfX, type PagedGeometry } from './pagedMath';

type Geometry = Pick<PagedGeometry, 'pitch' | 'textW'>;

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
/** \s covers no-break and ideographic spaces, but not the zero-width characters. */
const INK = /[^\s\u200b-\u200d\u2060\ufeff]/;
const MEDIA = new Set(['img', 'svg', 'image', 'video', 'audio', 'canvas', 'object', 'embed', 'iframe', 'hr', 'math', 'input', 'button']);
const HIDDEN = new Set(['script', 'style', 'template', 'noscript', 'head', 'title']);

function isDecorated(el: Element): boolean {
  const view = el.ownerDocument.defaultView;
  if (!view) return false;
  const cs = view.getComputedStyle(el);
  if (cs.backgroundImage !== '' && cs.backgroundImage !== 'none') return true;
  for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const)
    if (parseFloat(cs[`border${side}Width`]) > 0 && !/^(none|hidden)?$/.test(cs[`border${side}Style`])) return true;
  return (['::before', '::after'] as const).some((p) => {
    const content = view.getComputedStyle(el, p).content;
    return content !== '' && content !== 'none' && content !== 'normal' && !/^"\s*"$/.test(content);
  });
}

/** Columns (pages) of a section, at least 1. */
export function contentColumns(doc: Document, g: Geometry): number {
  const body = doc.body ?? doc.documentElement;
  if (!body) return 1;
  const range = doc.createRange();
  /** Last column with ink so far. The first page is always there. */
  let last = 0;

  /** Nothing in the range reaches past `last` (one native call, however much is in it). */
  const isBehind = (): boolean => {
    const r = range.getBoundingClientRect();
    return (r.width <= 0 && r.height <= 0) || columnOfX(r.right, g) <= last;
  };

  /** Ink of this node itself, not of its descendants. Styles are read only when they matter. */
  const count = (node: Text | Element): void => {
    let rects: DOMRectList;
    if (node.nodeType === TEXT_NODE) {
      if (!INK.test((node as Text).data)) return;
      range.selectNodeContents(node);
      rects = range.getClientRects();
    } else rects = (node as Element).getClientRects();
    // The column a rect belongs to: what is too wide for its column does not make further pages.
    let col = 0;
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i]!;
      if (r.height > 0 && r.width > 0) col = Math.max(col, columnOfBox(r, g));
    }
    if (col <= last) return;
    if (node.nodeType === TEXT_NODE || MEDIA.has((node as Element).localName) || isDecorated(node as Element)) last = col;
  };

  /** From the end, where the last page nearly always is, skipping whatever cannot add a page. */
  const scan = (parent: Element): void => {
    for (let child = parent.lastChild; child; child = child.previousSibling) {
      if (child.nodeType !== TEXT_NODE && child.nodeType !== ELEMENT_NODE) continue;
      if (HIDDEN.has((child as Element).localName)) continue;
      range.selectNode(child);
      if (isBehind()) continue;
      const before = last;
      if (child.nodeType === ELEMENT_NODE) scan(child as Element);
      count(child as Text | Element);
      if (last === before) continue;
      range.setStart(parent, 0);
      range.setEndBefore(child);
      if (isBehind()) return;
    }
  };

  scan(body);
  return last + 1;
}
