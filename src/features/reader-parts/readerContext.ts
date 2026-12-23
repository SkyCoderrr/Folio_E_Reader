/**
 * What was right-clicked in a book page. Reads the section document only (it lives in an iframe of
 * its own realm, so no `instanceof`), and returns plain values in app-window coordinates.
 */
import {
  buildSectionText,
  caretAt,
  offsetOfBoundary,
} from '../../engine/renderers/flow/sectionText';
import { readingBlocks } from '../../engine/search';
import { readPassage, type Passage } from '../passages/passage';
import { outsideUrl } from './externalUrl';
import type { ViewerImage } from './ImageViewer';
import { hostRect, placeOf, type AnchorRect, type Place } from './place';

export interface ReaderContext {
  /** Menu position in the app window. */
  x: number;
  y: number;
  sectionIndex: number;
  /** UTF-16 section offset of the selection start or the clicked character; null on empty space. */
  charOffset: number | null;
  /** Selected text, '' when nothing is selected. */
  selection: string;
  /** The selection as the search reads it; '' when it runs over several paragraphs. */
  searchText: string;
  /** The selection as it reads, and where it is; null when it holds no text. */
  passage?: Passage | null;
  image: ViewerImage | null;
  /** Link under the pointer: the address when it leads out of the book, else the raw href. */
  link: string | null;
}

const XLINK = 'http://www.w3.org/1999/xlink';
const isElement = (n: unknown): n is Element => (n as Node | null)?.nodeType === 1;

/** The <img> or the outermost <svg> `target` is part of. */
export function pictureOf(target: EventTarget | null): Element | null {
  if (!isElement(target)) return null;
  if (target.localName === 'img') return target;
  let svg = target.closest('svg');
  while (svg?.parentElement?.closest('svg')) svg = svg.parentElement.closest('svg');
  return svg;
}

/** The picture `target` belongs to: <img>, or an <svg> (a cover wrapper gives its inner image). */
export function imageAt(target: EventTarget | null): ViewerImage | null {
  const el = pictureOf(target);
  if (!el) return null;
  if (el.localName === 'img') {
    const img = el as HTMLImageElement;
    const src = img.currentSrc || img.src;
    return safeSrc(src) ? { src, alt: img.alt.trim() } : null;
  }
  const svg = el;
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

/** Pictures smaller than this are ornaments. */
const PICTURE_PX = 48;
/** The picture `target` belongs to when it is big enough to look at. */
export function pictureAt(target: EventTarget | null): Element | null {
  const el = pictureOf(target);
  const box = el?.getBoundingClientRect();
  return el && box && Math.max(box.width, box.height) >= PICTURE_PX && imageAt(el) ? el : null;
}

/** Section numbers of the mounted book pages (attachBookInteractions). */
const sections = new WeakMap<HTMLIFrameElement, number>();
export const noteSection = (iframe: HTMLIFrameElement, index: number) =>
  void sections.set(iframe, index);

export interface PointedContext {
  context: ReaderContext;
  /** What the menu belongs to: it closes when this moves. */
  place: Place;
}

/** A right-click (or a long press) on something in a book page. */
export function readerContext(
  e: MouseEvent,
  iframe: HTMLIFrameElement,
  sectionIndex: number,
): PointedContext {
  const doc = iframe.contentDocument!;
  const frame = iframe.getBoundingClientRect();
  const target = e.target;
  const range = selectedRange(doc);
  const at = range
    ? { node: range.startContainer, offset: range.startOffset }
    : caretAt(doc, e.clientX, e.clientY);
  return {
    context: {
      x: frame.left + e.clientX,
      y: frame.top + e.clientY,
      sectionIndex,
      charOffset: at ? offsetOfBoundary(buildSectionText(doc), at.node, at.offset) : null,
      ...selectionOf(doc, range, sectionIndex),
      image: imageAt(target),
      link: linkOf(target),
    },
    place: placeOf(isElement(target) ? target : doc.documentElement, iframe),
  };
}

/** Whether the menu was asked for with Shift+F10 or the menu key: no button then. */
export const fromKeyboard = (e: MouseEvent): boolean => e.button < 0;

/** Clear of the title bar that can cover the top of the page. */
const TOP_PX = 64;
const EDGE_PX = 24;

/** The sections on screen, and what is selected in them where it can be seen. */
function pagesShown(surface: Element) {
  const page = surface.getBoundingClientRect();
  const inPage = (r: AnchorRect) =>
    r.left <= page.right && r.right >= page.left && r.top <= page.bottom && r.bottom >= page.top;
  const pages = [...surface.querySelectorAll('iframe')].filter(
    (f) => sections.has(f) && f.contentDocument && inPage(f.getBoundingClientRect()),
  );
  let selected: { iframe: HTMLIFrameElement; range: Range; box: AnchorRect } | null = null;
  for (const iframe of pages) {
    const range = selectedRange(iframe.contentDocument!);
    const box = range && moved(range.getBoundingClientRect(), iframe);
    if (range && box && inPage(box)) selected = { iframe, range, box };
  }
  return { page, inPage, pages, selected };
}

/** The selected words on the page shown, as the search reads them (ReaderContext.searchText). */
export function selectedOnPage(surface: Element): string {
  const { selected } = pagesShown(surface);
  return selected ? searchTextOf(readingBlocks(selected.iframe.contentDocument!, selected.range)) : '';
}

/**
 * The menu for the page as a whole: asked for by key, or beside the text. It opens at the focused
 * link or the selection when they can be seen, else at `at` or the top of the page, and offers the
 * largest picture on the page, which has no other keyboard path.
 */
export function pageContext(
  surface: Element,
  { target = null, at }: { target?: Element | null; at?: { x: number; y: number } } = {},
): PointedContext | null {
  const { page, inPage, pages, selected } = pagesShown(surface);
  const first = pages[0];
  if (!first) return null;

  const a = target?.closest('a[href]') ?? null;
  const linkFrame = a && pages.find((f) => f.contentDocument === a.ownerDocument);
  const link = a && linkFrame && inPage(hostRect(a, linkFrame)) ? hostRect(a, linkFrame) : null;
  const iframe = link ? linkFrame! : (selected?.iframe ?? first);
  const doc = iframe.contentDocument!;
  const range = selected?.iframe === iframe ? selected.range : null;
  const box = link ?? (range ? selected!.box : null);
  const spot = at ??
    (box && { x: box.left, y: Math.min(box.bottom, page.bottom) }) ?? {
      x: Math.max(page.left, first.getBoundingClientRect().left) + EDGE_PX,
      y: page.top + TOP_PX,
    };
  return {
    context: {
      ...spot,
      sectionIndex: sections.get(iframe)!,
      charOffset: range
        ? offsetOfBoundary(buildSectionText(doc), range.startContainer, range.startOffset)
        : null,
      ...selectionOf(doc, range, sections.get(iframe)!),
      image: imageAt(largestPicture(pages, page)),
      link: link ? linkOf(a) : null,
    },
    place: placeOf(link ? a! : doc.documentElement, iframe),
  };
}

/** The menu for a piece of text that need not be selected, at a point of the app window. */
export function passageContext(
  { iframe, sectionIndex, range }: { iframe: HTMLIFrameElement; sectionIndex: number; range: Range },
  at: { x: number; y: number },
): PointedContext {
  const doc = iframe.contentDocument!;
  const blocks = readingBlocks(doc, range);
  const passage = readPassage(doc, range, sectionIndex);
  return {
    context: {
      ...at,
      sectionIndex,
      charOffset: offsetOfBoundary(buildSectionText(doc), range.startContainer, range.startOffset),
      selection: passage?.paragraphs.join('\n') ?? '',
      searchText: searchTextOf(blocks),
      passage,
      image: null,
      link: null,
    },
    place: placeOf(range.startContainer.parentElement ?? doc.documentElement, iframe),
  };
}

function largestPicture(pages: HTMLIFrameElement[], page: DOMRect): Element | null {
  let best: Element | null = null;
  let most = 0;
  for (const iframe of pages)
    for (const el of iframe.contentDocument!.querySelectorAll('img, svg')) {
      const r = moved(el.getBoundingClientRect(), iframe);
      const width = Math.min(r.right, page.right) - Math.max(r.left, page.left);
      const height = Math.min(r.bottom, page.bottom) - Math.max(r.top, page.top);
      const seen = Math.max(0, width) * Math.max(0, height);
      if (seen > most && pictureAt(el)) [best, most] = [el, seen];
    }
  return best;
}

const moved = (r: DOMRect, iframe: HTMLIFrameElement): AnchorRect => {
  const frame = iframe.getBoundingClientRect();
  return {
    left: frame.left + r.left,
    top: frame.top + r.top,
    right: frame.left + r.right,
    bottom: frame.top + r.bottom,
  };
};
/** Words that run over several paragraphs are nowhere to be found. */
const searchTextOf = (blocks: string[]): string => (blocks.length === 1 ? blocks[0]! : '');
function selectedRange(doc: Document): Range | null {
  const s = doc.getSelection();
  return s && !s.isCollapsed && s.rangeCount ? s.getRangeAt(0) : null;
}
function selectionOf(doc: Document, range: Range | null, sectionIndex: number) {
  if (!range) return { selection: '', searchText: '', passage: null };
  const blocks = readingBlocks(doc, range);
  return {
    selection: doc.getSelection()!.toString().trim(),
    searchText: searchTextOf(blocks),
    passage: readPassage(doc, range, sectionIndex),
  };
}
function linkOf(target: EventTarget | null): string | null {
  const raw = isElement(target) && target.closest('a[href]')?.getAttribute('href');
  return raw ? (outsideUrl(raw) ?? raw) : null;
}
