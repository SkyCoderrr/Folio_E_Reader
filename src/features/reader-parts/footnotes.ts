/**
 * Footnotes: which links in a book open a note, and what the note says. The note is turned into a
 * small plain tree (NoteNode) from an allow-list, so nothing of the book's markup (scripts, event
 * attributes, styles, ids, remote images) ever reaches the app document.
 */
import type { BookSource } from '../../engine/book/BookSource';
import { readSection } from '../../engine/search/bookSearch';

export type NoteNode = string | NoteElement;
export interface NoteElement {
  tag: string;
  lang?: string;
  dir?: 'ltr' | 'rtl';
  /** Links only: the raw href as written in section `Footnote.sectionIndex`. */
  href?: string;
  children: NoteNode[];
}
export interface Footnote {
  /** The marker as printed, without brackets: "12", "*". Empty when it is a word or missing. */
  marker: string;
  /** Section the note is in; hrefs inside it are relative to this section. */
  sectionIndex: number;
  /** Book-level href of the note ("notes.xhtml#n12"), for renderer.goTo({ href }). */
  href: string;
  content: NoteNode[];
}

const OPS = 'http://www.idpf.org/2007/ops';
const NOTE_REFS = ['noteref', 'doc-noteref'];
const BACKLINKS = ['backlink', 'doc-backlink', 'referrer'];
const NOTE_TYPES = ['footnote', 'endnote', 'rearnote', 'note', 'doc-footnote', 'doc-endnote'];
const NOTE_LISTS = ['footnotes', 'endnotes', 'rearnotes', 'doc-endnotes', 'doc-chapter', 'chapter'];
const INLINE = new Set(
  'a abbr b bdi bdo big cite code em font i q s small span strong sub sup u'.split(' '),
);
const HEADINGS = /^h[1-6]$/;
/** 12, [12], (iv), 注3, *, †, ①: what note markers look like. */
const MARKER =
  /^[[({（［【〔<]?\s*(?:note|注|註|注释)?\s*(\d{1,4}[a-z]?|[ivxlc]{1,7}|[a-z]|[*†‡§¶‖#※]{1,4}|[\u2460-\u2473\u3251-\u32bf])\s*[\])}）］】〕>]?[.:]?$/iu;
const BACK_ARROW = /^[\s[(]*(?:[↩↑⤴⏎←^⬆⇑▲]\ufe0e?|back|return|返回)[\s\])]*$/iu;

/** epub:type and role of an element, lower case. */
function semantics(el: Element): string[] {
  const type = el.getAttributeNS(OPS, 'type') ?? el.getAttribute('epub:type') ?? '';
  return `${type} ${el.getAttribute('role') ?? ''}`.toLowerCase().split(/\s+/).filter(Boolean);
}
const is = (el: Element, words: readonly string[]) => semantics(el).some((s) => words.includes(s));
const textOf = (n: Node | null) => (n?.textContent ?? '').replace(/\s+/g, ' ').trim();

function isRaised(a: Element): boolean {
  const only =
    a.children.length === 1 && textOf(a) === textOf(a.children[0]!) ? a.children[0]! : null;
  const candidates: Element[] = only ? [only, a] : [a];
  // One <sup> can hold several markers: "<sup><a>1</a>, <a>2</a></sup>".
  for (let p = a.parentElement; p && INLINE.has(p.localName); p = p.parentElement)
    candidates.push(p);
  return candidates.some((el) => {
    if (el.localName === 'sup') return true;
    const align = el.ownerDocument.defaultView?.getComputedStyle(el).verticalAlign ?? '';
    return align === 'super' || align === 'text-top' || parseFloat(align) > 0;
  });
}

const blockOf = (el: Element): Element => {
  let b = el;
  while (INLINE.has(b.localName) && b.parentElement) b = b.parentElement;
  return b;
};
/** Whether nothing is printed before `el` in its paragraph: the place of a note's own number. */
function startsBlock(el: Element): boolean {
  const range = el.ownerDocument.createRange();
  range.setStart(blockOf(el), 0);
  range.setEndBefore(el);
  return range.toString().trim() === '';
}

/**
 * - 'note': the book says so (epub:type noteref, role doc-noteref);
 * - 'maybe': it looks like a marker (raised or bracketed number or symbol); findFootnote decides;
 * - null: an ordinary link, including the "back to text" links inside notes.
 */
export function noteLinkKind(a: Element): 'note' | 'maybe' | null {
  const href = a.getAttribute('href') ?? '';
  if (!href.includes('#') || /^(?!blob:)[a-z][a-z\d+.-]*:/i.test(href)) return null;
  if (is(a, BACKLINKS)) return null;
  if (is(a, NOTE_REFS)) return 'note';
  const text = textOf(a);
  if (!MARKER.test(text)) return null;
  const bracketed = /^[[({（［【〔]/.test(text);
  if (!bracketed && !isRaised(a)) return null;
  // At the start of its paragraph it is the note's own number, which leads back to the text.
  return startsBlock(a) ? null : 'maybe';
}

/**
 * The link a click at (x, y) in the section document is meant for. The enlarged hit area of a note
 * marker lies over its neighbours ("[1][2]"), so among the links there it is the one whose text is
 * nearest.
 */
export function linkAtPoint(hit: Element, x: number, y: number): Element {
  let best = hit;
  let least = Infinity;
  for (const a of [hit, ...blockOf(hit).querySelectorAll('a[href]')]) {
    const style = a.ownerDocument.defaultView?.getComputedStyle(a);
    const px = (side: string) => parseFloat(style?.getPropertyValue(`padding-${side}`) ?? '') || 0;
    for (const r of a.getClientRects()) {
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      const dx = Math.max(r.left + px('left') - x, x - (r.right - px('right')), 0);
      const dy = Math.max(r.top + px('top') - y, y - (r.bottom - px('bottom')), 0);
      const far = Math.hypot(dx, dy);
      if (far < least) [best, least] = [a, far];
    }
  }
  return best;
}

/** The marker without brackets, for the popover title. */
export const markerOf = (a: Element): string => MARKER.exec(textOf(a))?.[1] ?? '';

/**
 * The note a link opens, or null when it is not one (then follow the link). `sectionIndex` is the
 * section `a` is in. Reads the target section from the book; nothing is mounted.
 */
export async function findFootnote(
  source: BookSource,
  sectionIndex: number,
  a: Element,
): Promise<Footnote | null> {
  const kind = noteLinkKind(a);
  if (!kind) return null;
  const raw = a.getAttribute('href')!;
  const href = bookHref(source, sectionIndex, raw);
  const target = source.resolveHref(href);
  if (!target?.anchor) return null;
  const doc =
    target.index === sectionIndex ? a.ownerDocument : await readSection(source, target.index);
  const found = target.anchor(doc);
  if (!found || !('nodeType' in found)) return null;
  const note = noteElement(found, kind);
  if (!note) return null;
  // "Back to text" links lead to the paragraph `a` is in, or to its whole file.
  const home = blockOf(a);
  const pointsBack = (link: Element) => {
    const to = link.getAttribute('href') ?? '';
    const back = source.resolveHref(bookHref(source, target.index, to));
    if (back?.index !== sectionIndex) return false;
    if (!to.includes('#')) return target.index !== sectionIndex;
    const at = back.anchor?.(a.ownerDocument);
    return (
      !!at &&
      'nodeType' in at &&
      (home.contains(at) || at.contains(home) || at.nextElementSibling === home)
    );
  };
  if (kind === 'maybe' && !isNote(note, found, markerOf(a), pointsBack)) return null;
  const marker = markerOf(a);
  const content = withoutMarker(readNote(note, pointsBack), marker);
  return content.length ? { marker, sectionIndex: target.index, href, content } : null;
}

export function bookHref(source: BookSource, sectionIndex: number, raw: string): string {
  const section = source.sections[sectionIndex];
  return raw.startsWith('#') ? `${section?.id ?? ''}${raw}` : (section?.resolveHref?.(raw) ?? raw);
}

/** The element that holds the whole note `target` marks. */
function noteElement(target: Element, kind: 'note' | 'maybe'): Element | null {
  let el = blockOf(target);
  const body = target.ownerDocument.body ?? target.ownerDocument.documentElement;
  if (el === body || (!textOf(el) && el.nextElementSibling)) {
    // <a id="n1"/> on its own before the paragraph it marks.
    const next = (el === body ? target : el).nextElementSibling;
    if (!next || INLINE.has(next.localName)) return null;
    el = next;
  }
  if (el.localName === 'td' || el.localName === 'th') el = el.parentElement ?? el;
  if (el.localName === 'dt' && el.nextElementSibling?.localName === 'dd')
    el = el.nextElementSibling;
  // A paragraph inside <li>, <aside> or <div class="footnote">: the note may have more of them.
  for (let p = el.parentElement; p && p !== body; p = p.parentElement) {
    const wraps =
      p.localName === 'li' ||
      p.localName === 'dd' ||
      p.localName === 'aside' ||
      is(p, NOTE_TYPES) ||
      /(?:^|[\s_-])(?:foot|end|rear)?note(?:$|[\s_-])/i.test(p.getAttribute('class') ?? '');
    // Not a wrapper around several notes, and not one the target is only a later part of.
    if (
      !wraps ||
      !p.contains(el) ||
      !startsWith(p, el) ||
      p.querySelectorAll(':scope > p[id], :scope > div[id]').length > 1
    )
      break;
    el = p;
  }
  if (HEADINGS.test(el.localName) || el === body || is(el, NOTE_LISTS)) return null;
  if ((el.textContent ?? '').length > MAX_CHARS) return null;
  if (kind === 'maybe' && el.localName === 'section') return null;
  return el;
}
const startsWith = (outer: Element, inner: Element): boolean => {
  const range = outer.ownerDocument.createRange();
  range.setStart(outer, 0);
  range.setEndBefore(inner);
  return range.toString().trim() === '';
};

/** Longer than this it is a chapter, not a note: the link is followed instead. */
const MAX_CHARS = 20_000;
const MAX_GUESSED_CHARS = 8000;
/** Extra evidence for a link that only looks like a marker. */
function isNote(
  note: Element,
  target: Element,
  marker: string,
  pointsBack: (a: Element) => boolean,
): boolean {
  if (is(note, NOTE_TYPES)) return true;
  const text = textOf(note);
  if (text.length > MAX_GUESSED_CHARS) return false;
  // The other end of a "back to text" link is in the middle of a paragraph; a note is not.
  if (note.contains(target) && !startsWith(note, target) && target !== note) return false;
  if ([...note.querySelectorAll('a[href]')].some(pointsBack)) return true;
  const own = MARKER.exec(text.split(' ', 1)[0]!)?.[1];
  return !!own && own.toLowerCase() === marker.toLowerCase();
}

const KEEP = new Set(
  (
    'p div span em i b strong small sup sub u s br hr ul ol li dl dt dd blockquote q cite code pre a ' +
    'table thead tbody tfoot tr td th caption ruby rt rp bdi bdo figure figcaption'
  ).split(' '),
);
const DROP = new Set(
  (
    'script style template noscript iframe object embed video audio canvas form input button select ' +
    'textarea link meta head title'
  ).split(' '),
);
const VOID = new Set(['br', 'hr']);
/** White space between their children is only source formatting. */
const STRUCTURE = new Set('table thead tbody tfoot tr ul ol dl ruby'.split(' '));
const PARAGRAPHS = new Set(['section', 'article', 'aside', 'header', 'footer', 'main']);

/** The note as an allow-listed tree, without its own number and its links back to the text. */
export function readNote(
  note: Element,
  pointsBack: (a: Element) => boolean = () => false,
): NoteNode[] {
  const read = (node: Node): NoteNode[] => {
    if (node.nodeType === 3 || node.nodeType === 4) return node.nodeValue ? [node.nodeValue] : [];
    if (node.nodeType !== 1) return [];
    const el = node as Element;
    const tag = el.localName.toLowerCase();
    if (DROP.has(tag) || is(el, BACKLINKS)) return [];
    if (tag === 'img' || tag === 'image') {
      const alt = el.getAttribute('alt')?.trim();
      return alt ? [alt] : [];
    }
    if (tag === 'a' && el.hasAttribute('href')) {
      const label = textOf(el);
      if (pointsBack(el) && (BACK_ARROW.test(label) || MARKER.test(label) || !label)) return [];
    }
    let children = [...el.childNodes].flatMap(read);
    if (STRUCTURE.has(tag)) children = children.filter((c) => typeof c !== 'string' || c.trim());
    const kept = HEADINGS.test(tag)
      ? 'strong'
      : PARAGRAPHS.has(tag)
        ? 'div'
        : KEEP.has(tag)
          ? tag
          : null;
    if (!kept) return children;
    if (!VOID.has(kept) && !children.some((c) => typeof c !== 'string' || c.trim()))
      return children.length ? [' '] : [];
    const out: NoteElement = { tag: kept, children: VOID.has(kept) ? [] : children };
    const lang = el.getAttribute('lang') ?? el.getAttribute('xml:lang');
    if (lang) out.lang = lang;
    const dir = el.getAttribute('dir');
    if (dir === 'ltr' || dir === 'rtl') out.dir = dir;
    if (kept === 'a') {
      const href = el.getAttribute('href');
      if (!href) return children;
      out.href = href;
    }
    return [out];
  };
  if (note.localName === 'tr') {
    // One row of a table of notes: number and text cells, shown as paragraphs.
    const cells = [...note.children].map((cell) => ({
      tag: 'div',
      children: [...cell.childNodes].flatMap(read),
    }));
    return trimStart(cells);
  }
  // The wrapper itself (li, dd, aside) says nothing outside its list; keep paragraphs.
  const own = read(note);
  const only = own[0];
  const content =
    own.length === 1 &&
    typeof only === 'object' &&
    ['li', 'dd', 'td', 'div', 'span'].includes(only.tag)
      ? only.children
      : own;
  return trimStart(content);
}

/** The note's own number, when it is plain text: the popover title already shows it. */
function withoutMarker(nodes: NoteNode[], marker: string): NoteNode[] {
  const [first, ...rest] = nodes;
  if (!marker || first === undefined) return nodes;
  if (typeof first !== 'string') {
    const children = withoutMarker(first.children, marker);
    return children === first.children ? nodes : trimStart([{ ...first, children }, ...rest]);
  }
  const text = first.trimStart();
  const lead = /^\W*/u.exec(text)![0].length;
  const at = text.startsWith(marker) ? 0 : text.startsWith(marker, lead) && lead <= 2 ? lead : -1;
  if (at < 0) return nodes;
  const after = text.slice(at + marker.length);
  // "12 men": a number that belongs to the sentence has no closing mark.
  const closed =
    /^\s*[\])}）］】〕.:、]+\s*/.exec(after)?.[0] ?? (/^\s*$/.test(after) ? after : null);
  if (closed === null) return nodes;
  return trimStart([after.slice(closed.length), ...rest]);
}

/** Drops the blank and the punctuation a removed number leaves behind ("[1]" -> "[" "]", ". "). */
function trimStart(nodes: NoteNode[]): NoteNode[] {
  const [first, ...rest] = nodes;
  if (first === undefined) return [];
  if (typeof first === 'string') {
    const text = first
      .replace(/^[\s\u00a0]*(?:\[\s*\]|\(\s*\))?[\s\u00a0]*[.:]?\s+/, '')
      .replace(/^\s+/, '');
    return text ? [text, ...rest] : trimStart(rest);
  }
  const children = VOID.has(first.tag) ? [] : trimStart(first.children);
  return children.length ? [{ ...first, children }, ...rest] : trimStart(rest);
}

/**
 * Larger hit area for note markers (they can be 8 px wide), for a <style> element of its own in the
 * section document. Padding and an equal negative margin: the text does not move.
 */
export const NOTE_MARKER_CSS = `@namespace epub url(${OPS});
a[epub|type~='noteref'], a[role~='doc-noteref'], sup > a[href*='#'], a[href*='#']:has(> sup:only-child) {
  padding: 0.4em 0.35em !important; margin: -0.4em -0.35em !important;
}
`;
