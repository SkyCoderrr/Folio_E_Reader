/**
 * A selected piece of the book as plain values: what is on the reading line, paragraph by paragraph.
 * Ruby readings, hidden text and the numbers of notes are not part of it. Read once, when the
 * selection is asked about: afterwards the page may be gone.
 */
import {
  buildSectionText,
  offsetOfBoundary,
  sectionString,
  type SectionText,
} from '../../engine/renderers/flow/sectionText';
import { hiddenBreaks } from '../../engine/search/fold';
import { BLOCKS, UNREAD } from '../../engine/search/sectionIndex';
import { noteLinkKind } from '../reader-parts/footnotes';

export interface Passage {
  sectionIndex: number;
  /** UTF-16 offsets in the section text (= Locator.charOffset), without the white space around it. */
  start: number;
  end: number;
  /** One string a paragraph; '\n' inside one is a line break of the book (a line of a poem). */
  paragraphs: string[];
  /**
   * How the text goes on from the start, about a line of it, never into the next paragraph. It tells
   * this place from others with the same words, when the text has been divided anew.
   */
  probe: string;
  lang?: string;
}

const PROBE_CHARS = 80;
const ELEMENT = 1;
const TEXT = 3;
/** Never in a book: XML forbids them. */
const LINE = '\u0001';
const PARAGRAPH = '\u0002';
const LINE_GAP = new RegExp(` ?${LINE} ?`, 'g');
/** An empty line parts paragraphs too, in books that have no others. */
const PARAGRAPH_GAP = new RegExp(`${PARAGRAPH}|${LINE}{2,}`);
const OUTER = new RegExp(`^[\\s${LINE}]+|[\\s${LINE}]+$`, 'g');

/** Null when the range holds nothing to read (a picture, white space). */
export function readPassage(doc: Document, range: Range, sectionIndex: number): Passage | null {
  const text = buildSectionText(doc);
  const raw = sectionString(text);
  let start = offsetOfBoundary(text, range.startContainer, range.startOffset);
  let end = offsetOfBoundary(text, range.endContainer, range.endOffset);
  while (start < end && /\s/.test(raw[start]!)) start++;
  while (end > start && /\s/.test(raw[end - 1]!)) end--;
  const paragraphs = paragraphsOf(doc, text, start, end);
  if (!paragraphs.length) return null;
  // Twice the length, for what is not read in between.
  const ahead = paragraphsOf(doc, text, start, Math.min(text.total, start + PROBE_CHARS * 2));
  const from = range.startContainer;
  const lang = (from.nodeType === ELEMENT ? (from as Element) : from.parentElement)
    ?.closest('[lang]')
    ?.getAttribute('lang');
  return {
    sectionIndex,
    start,
    end,
    paragraphs,
    probe: Array.from(ahead[0]!.split('\n')[0]!).slice(0, PROBE_CHARS).join('').trim(),
    ...(lang ? { lang } : {}),
  };
}

function paragraphsOf(doc: Document, text: SectionText, from: number, to: number): string[] {
  return clean(rawText(doc, text, from, to));
}

function clean(marked: string): string[] {
  const text = hiddenBreaks(marked)
    .replace(/[\u00ad\u200b\u2060\ufeff]/g, '')
    .replace(/[ \t\r\n\f]+/g, ' ')
    .replace(LINE_GAP, LINE);
  return text
    .split(PARAGRAPH_GAP)
    .map((p) => p.replace(OUTER, '').replaceAll(LINE, '\n'))
    .filter(Boolean);
}

/** The raw text of [from, to) that is read, with LINE and PARAGRAPH where the lines are parted. */
function rawText(doc: Document, text: SectionText, from: number, to: number): string {
  const { nodes, starts, lengths } = text;
  let i = nodes.findIndex((_, k) => starts[k]! + lengths[k]! > from);
  if (i < 0 || from >= to) return '';
  const look = looks(doc);
  let out = '';
  let skipping: Node | null = null;
  for (let el = nodes[i]!.parentElement; el; el = el.parentElement)
    if (look.unread(el)) skipping = el;
  // Iterative: a broken book can nest deeper than the call stack allows.
  for (let n: Node | null = nodes[i]!; n;) {
    if (n.nodeType === ELEMENT) {
      const el = n as Element;
      if (look.block(el)) out += PARAGRAPH;
      else if (el.localName === 'br' && !skipping) out += LINE;
      if (!skipping && look.unread(el)) skipping = el;
    } else if (n.nodeType === TEXT && n === nodes[i]) {
      const start = starts[i]!;
      if (start >= to) break;
      if (!skipping) {
        const piece = (n as Text).data.slice(Math.max(0, from - start), to - start);
        out += look.keepsLines((n as Text).parentElement) ? piece.replace(/\r?\n/g, LINE) : piece;
      }
      if (++i === nodes.length) break;
    }
    let next: Node | null = n.firstChild;
    while (!next && n) {
      if (n === skipping) skipping = null;
      if (n.nodeType === ELEMENT && look.block(n as Element)) out += PARAGRAPH;
      next = n.nextSibling;
      if (!next) n = n.parentNode;
    }
    n = next;
  }
  return out;
}

/** How elements are laid out: as the page shows them, or by their names where there is no page. */
function looks(doc: Document) {
  const view = doc.defaultView;
  const style = (el: Element | null) => (el && view ? view.getComputedStyle(el) : null);
  return {
    block: (el: Element) => {
      const display = style(el)?.display;
      if (!display || display === 'inline') return BLOCKS.has(el.localName) && !display;
      return /^(?:block|flow-root|list-item|flex|grid|table)/.test(display);
    },
    unread: (el: Element) => {
      if (UNREAD.has(el.localName) || el.hasAttribute('hidden')) return true;
      if (el.localName === 'a' && noteLinkKind(el)) return true;
      const s = style(el);
      return s?.display === 'none' || s?.visibility === 'hidden';
    },
    keepsLines: (el: Element | null) => {
      const space = style(el)?.whiteSpace;
      return space ? /^(?:pre|break-spaces)/.test(space) : !!el?.closest('pre');
    },
  };
}
