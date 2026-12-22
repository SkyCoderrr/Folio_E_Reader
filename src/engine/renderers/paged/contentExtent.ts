/**
 * How many pages a section really fills. The bounding box of its body is not enough: trailing empty
 * paragraphs, the line box under a full-height image and other blank boxes reach into one more
 * column and showed as an empty page. Counted here is ink: text, media, and boxes with a visible
 * border, background image or generated content.
 */
import { columnOfX, columnsForRight } from './pagedMath';

const TEXT_NODE = 3;
/** NodeFilter.SHOW_ELEMENT | SHOW_TEXT */
const SHOW_NODES = 1 | 4;
/** \s covers no-break and ideographic spaces, but not the zero-width characters. */
const INK = /[^\s\u200b-\u200d\u2060\ufeff]/;
const MEDIA = new Set(['img', 'svg', 'image', 'video', 'audio', 'canvas', 'object', 'embed', 'iframe', 'hr', 'math', 'input', 'button']);
const HIDDEN = new Set(['script', 'style', 'template', 'noscript', 'head', 'title']);

/** Content right edge (document x) of a section: union of every box in its body. */
function contentRight(doc: Document, body: Element): number {
  const r = doc.createRange();
  r.selectNodeContents(body);
  const rect = r.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0 ? rect.right : 0;
}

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

/** Last column with ink of this node itself (not of its descendants); -1 when it has none. */
function inkColumn(node: Node, pitch: number): number {
  let rects: DOMRectList;
  if (node.nodeType === TEXT_NODE) {
    const parent = node.parentNode as Element | null;
    if (!INK.test((node as Text).data) || (parent && HIDDEN.has(parent.localName))) return -1;
    const r = node.ownerDocument!.createRange();
    r.selectNodeContents(node);
    rects = r.getClientRects();
  } else {
    const el = node as Element;
    if (HIDDEN.has(el.localName) || (!MEDIA.has(el.localName) && !isDecorated(el))) return -1;
    rects = el.getClientRects();
  }
  let col = -1;
  // The column a rect starts in: what is too wide for its column does not make further pages.
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    if (r.height > 0 && r.width > 0) col = Math.max(col, columnOfX(r.left + 1, pitch));
  }
  return col;
}

/** Columns (pages) of a section, at least 1. */
export function contentColumns(doc: Document, pitch: number): number {
  const body = doc.body ?? doc.documentElement;
  if (!body) return 1;
  const boxes = columnsForRight(contentRight(doc, body), pitch);
  if (boxes === 1) return 1;
  const walker = doc.createTreeWalker(body, SHOW_NODES);
  let node: Node = body;
  while (node.lastChild) node = node.lastChild;
  walker.currentNode = node;
  // Usually the last inked node ends the last column, and this stops at once. Otherwise the end is
  // blank, or something earlier reaches further (a float): then every node counts.
  let last = -1;
  for (let n: Node | null = node; n && n !== body; n = walker.previousNode()) {
    last = Math.max(last, inkColumn(n, pitch));
    if (last + 1 >= boxes) return boxes;
  }
  return last < 0 ? 1 : last + 1;
}
