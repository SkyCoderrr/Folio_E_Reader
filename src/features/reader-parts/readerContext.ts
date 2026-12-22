/**
 * What was right-clicked in a book page. Reads the section document only (it lives in an iframe of
 * its own realm, so no `instanceof`), and returns plain values in app-window coordinates.
 */
import {
  buildSectionText,
  caretAt,
  offsetOfBoundary,
} from '../../engine/renderers/flow/sectionText';
import type { AnchorRect } from './FootnotePopover';
import type { ViewerImage } from './ImageViewer';

export interface ReaderContext {
  /** Menu position in the app window. */
  x: number;
  y: number;
  sectionIndex: number;
  /** UTF-16 section offset of the selection start or the clicked character; null on empty space. */
  charOffset: number | null;
  /** Selected text, '' when nothing is selected. */
  selection: string;
  image: ViewerImage | null;
  /** Raw href of the link under the pointer. */
  link: string | null;
}

const XLINK = 'http://www.w3.org/1999/xlink';
const isElement = (n: unknown): n is Element => (n as Node | null)?.nodeType === 1;

/** The picture `target` belongs to: <img>, or an <svg> (a cover wrapper gives its inner image). */
export function imageAt(target: EventTarget | null): ViewerImage | null {
  if (!isElement(target)) return null;
  if (target.localName === 'img') {
    const img = target as HTMLImageElement;
    const src = img.currentSrc || img.src;
    return safeSrc(src) ? { src, alt: img.alt.trim() } : null;
  }
  let svg = target.closest('svg');
  while (svg?.parentElement?.closest('svg')) svg = svg.parentElement.closest('svg');
  if (!svg) return null;
  const alt = (
    svg.getAttribute('aria-label') ??
    svg.querySelector('title')?.textContent ??
    ''
  ).trim();
  const pictures = svg.querySelectorAll('image');
  if (
    pictures.length === 1 &&
    !svg.querySelector('path, text, rect, circle, ellipse, polygon, polyline, line, use')
  ) {
    const src =
      pictures[0]!.getAttribute('href') ?? pictures[0]!.getAttributeNS(XLINK, 'href') ?? '';
    return safeSrc(src) ? { src, alt } : null;
  }
  // As a data: image the drawing cannot run scripts or load anything. Page styles do not reach it,
  // so the inherited text colour is written down.
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const box = svg.getBoundingClientRect();
  if (!copy.getAttribute('viewBox') && box.width && box.height)
    copy.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
  if (box.width && box.height) {
    copy.setAttribute('width', String(Math.round(box.width)));
    copy.setAttribute('height', String(Math.round(box.height)));
  }
  const color = svg.ownerDocument.defaultView?.getComputedStyle(svg).color;
  if (color) copy.style.color = color;
  const markup = new XMLSerializer().serializeToString(copy);
  return {
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`,
    alt,
    vector: true,
  };
}
/** Pictures of the book only: a remote address would be a request to a stranger. */
const safeSrc = (src: string) => /^(?:blob:|data:image\/)/i.test(src);

/**
 * Whether a plain click should enlarge the picture: it is shown clearly smaller than it is, big
 * enough to be content, and not a link. Small ornaments and full-size pictures keep turning pages.
 */
export function clickEnlarges(target: EventTarget | null): boolean {
  if (!isElement(target) || target.closest('a[href]')) return false;
  if (target.localName !== 'img') return false;
  const { naturalWidth: w, naturalHeight: h } = target as HTMLImageElement;
  const shown = target.getBoundingClientRect();
  return Math.max(w, h) >= 240 && shown.width > 0 && w >= shown.width * 1.25;
}

export function readerContext(
  e: MouseEvent,
  iframe: HTMLIFrameElement,
  sectionIndex: number,
): ReaderContext {
  const doc = iframe.contentDocument!;
  const frame = iframe.getBoundingClientRect();
  const target = e.target;
  const selected = doc.getSelection();
  const range =
    selected && !selected.isCollapsed && selected.rangeCount ? selected.getRangeAt(0) : null;
  // Shift+F10 and the menu key: no pointer. Open at the selection, else at the top of the page.
  const keyboard = e.button !== 2 && e.detail === 0 && e.clientX === 0 && e.clientY === 0;
  const box = keyboard && range ? range.getBoundingClientRect() : null;
  const x = box ? box.left : e.clientX;
  const y = box ? box.bottom : e.clientY;
  let at: { node: Node; offset: number } | null = null;
  if (range) at = { node: range.startContainer, offset: range.startOffset };
  else if (!keyboard) at = caretAt(doc, x, y);
  const link = isElement(target) ? target.closest('a[href]') : null;
  return {
    x: frame.left + x,
    y: frame.top + y,
    sectionIndex,
    charOffset: at ? offsetOfBoundary(buildSectionText(doc), at.node, at.offset) : null,
    selection: range ? selected!.toString().trim() : '',
    image: imageAt(target),
    link: link?.getAttribute('href') ?? null,
  };
}

/** Rectangle of an element of a book page in the app window (first line of a wrapped link). */
export function hostRect(el: Element, iframe: HTMLIFrameElement): AnchorRect {
  const frame = iframe.getBoundingClientRect();
  const r = el.getClientRects()[0] ?? el.getBoundingClientRect();
  return {
    left: frame.left + r.left,
    top: frame.top + r.top,
    right: frame.left + r.right,
    bottom: frame.top + r.bottom,
  };
}
