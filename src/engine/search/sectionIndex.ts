/**
 * The searchable text of one section document. The raw string is exactly the one
 * Locator.charOffset indexes (buildSectionText); block boundaries, line breaks and text that is not
 * part of the reading line (ruby annotations, hidden notes) are marked on the side.
 *
 * Known limit: the document is read without its stylesheets, so text that only a CSS rule hides
 * (`.gone { display: none }`) is searched and listed as if it could be seen. `hidden` attributes are
 * honoured. Guessing at the rules from here would be worse: leaving out text that is shown.
 */
import {
  buildSectionText,
  offsetOfBoundary,
  sectionString,
  type SectionText,
} from '../renderers/flow/sectionText';
import { noteLinkKind } from '../../features/reader-parts/footnotes';
import { BLOCK_BREAK, charWidth, FoldBuilder, hiddenBreaks, type Folded } from './fold';

export const BLOCKS = new Set(
  (
    'address article aside blockquote body caption center dd details dialog div dl dt fieldset ' +
    'figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary ' +
    'table tbody td tfoot th thead tr ul'
  ).split(' '),
);
/** Counted by charOffset but not shown on the reading line. */
export const UNREAD = new Set([
  'rt',
  'rp',
  'title',
  'desc',
  'metadata',
  'annotation',
  'annotation-xml',
]);
const ELEMENT = 1;
const TEXT = 3;

/** Where a run of reading text sits in the raw string; `gap` = what separates it from the last. */
export interface Run {
  start: number;
  end: number;
  gap: 'block' | 'line' | null;
  /** The number of a note: found by a search, but no part of a quotation. */
  note?: boolean;
}

export interface SectionIndex {
  raw: string;
  runs: Run[];
  folded: Folded;
}

export interface RawMatch {
  /** Raw UTF-16 offset (= Locator.charOffset) and length. */
  start: number;
  length: number;
}

export interface Excerpt {
  before: string;
  match: string;
  after: string;
}

export function indexSection(
  doc: Document,
  text: SectionText = buildSectionText(doc),
): SectionIndex {
  const raw = sectionString(text);
  const runs = readingRuns(doc, text);
  const fold = new FoldBuilder(raw.length);
  for (const { start, end, gap } of runs) {
    if (gap) fold.gap(gap, start);
    fold.add(raw.slice(start, end), start);
  }
  return { raw, runs, folded: fold.done() };
}

/**
 * The text of a range as the search reads it (no ruby readings, no hidden text), one string for
 * each paragraph it touches. A match never runs across paragraphs, so only a single one can be
 * looked up.
 */
export function readingBlocks(doc: Document, range: Range): string[] {
  const text = buildSectionText(doc);
  const from = offsetOfBoundary(text, range.startContainer, range.startOffset);
  const to = offsetOfBoundary(text, range.endContainer, range.endOffset);
  const source = { raw: sectionString(text), runs: readingRuns(doc, text) };
  const blocks: string[] = [];
  let start = from;
  for (const r of source.runs) {
    if (r.gap !== 'block' || r.start <= from) continue;
    if (r.start >= to) break;
    blocks.push(readingText(source, start, r.start));
    start = r.start;
  }
  blocks.push(readingText(source, start, to));
  return blocks.map((b) => b.trim()).filter(Boolean);
}

export function readingRuns(doc: Document, text: SectionText): Run[] {
  const runs: Run[] = [];
  let node = 0; // next entry of text.nodes; both walks are in document order
  let gap: Run['gap'] = null;
  const root = doc.body ?? doc.documentElement;
  let skipping: Node | null = null;
  let marker: Node | null = null;
  // Iterative: a broken book can nest deeper than the call stack allows.
  for (let n: Node | null = root; n && node < text.nodes.length;) {
    if (n.nodeType === ELEMENT) {
      const el = n as Element;
      if (BLOCKS.has(el.localName)) gap = 'block';
      else if (el.localName === 'br') gap ??= 'line';
      if (!skipping && (UNREAD.has(el.localName) || el.hasAttribute('hidden'))) skipping = el;
      if (el.localName === 'a' && noteLinkKind(el)) marker = el;
    } else if (n.nodeType === TEXT && n === text.nodes[node]) {
      const start = text.starts[node]!;
      const length = text.lengths[node]!;
      node++;
      if (!skipping) {
        runs.push({ start, end: start + length, gap, ...(marker ? { note: true } : {}) });
        gap = null;
      }
    }
    let next: Node | null = n.firstChild;
    while (!next && n) {
      if (n === skipping) skipping = null;
      if (n === marker) marker = null;
      if (n.nodeType === ELEMENT && BLOCKS.has((n as Element).localName)) gap = 'block';
      if (n === root) break;
      next = n.nextSibling;
      if (!next) n = n.parentNode;
    }
    n = next;
  }
  return runs;
}

/** Non-overlapping matches of a folded query, in reading order. */
export function* matchesIn(index: SectionIndex, query: string): Generator<RawMatch> {
  const { text, starts, ends } = index.folded;
  if (!query || query.includes(BLOCK_BREAK)) return;
  let done = 0; // raw end of the last match ("ß" folds to two units, both match "s")
  for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + 1)) {
    const start = starts[at]!;
    if (start < done) continue;
    done = ends[at + query.length - 1]!;
    yield { start, length: done - start };
  }
}

const HIDDEN_CHARS = /[\u00ad\u200b\u2060\ufeff]/g;
/** Reading text of the raw range [from, to), white space collapsed. */
function readingText(
  index: Pick<SectionIndex, 'raw' | 'runs'>,
  from: number,
  to: number,
  quoted = false,
): string {
  let out = '';
  for (let i = firstRun(index.runs, from); i < index.runs.length; i++) {
    const r = index.runs[i]!;
    if (r.start >= to) break;
    if (quoted && r.note) continue;
    if (r.gap && r.start > from) out += ' ';
    out += hiddenBreaks(index.raw.slice(Math.max(from, r.start), Math.min(to, r.end)));
  }
  return out.replace(HIDDEN_CHARS, '').replace(/\s+/g, ' ');
}

export interface Surroundings {
  before: string;
  after: string;
  /** Where paragraphs begin in that, counted from the place itself. */
  breaks: number[];
}
const SURROUNDING_CHARS = 80;

/** What is read on both sides of a raw offset, without white space: that depends on the lines. */
export function surroundingsOf(index: SectionIndex, at: number): Surroundings {
  const text = (from: number, to: number) => readingText(index, from, to).replace(/\s+/g, '');
  const reach = SURROUNDING_CHARS * 3; // indents and readings of ruby are not counted
  const before = text(Math.max(0, at - reach), at).slice(-SURROUNDING_CHARS);
  const after = text(at, at + reach).slice(0, SURROUNDING_CHARS);
  const breaks: number[] = [];
  for (let i = firstRun(index.runs, at - reach); i < index.runs.length; i++) {
    const { start, gap } = index.runs[i]!;
    if (start < at - reach) continue;
    const n = start < at ? -text(start, at).length : text(at, start).length;
    if (n > after.length || start > at + reach) break;
    if (gap && n >= -before.length) breaks.push(n);
  }
  return { before, after, breaks };
}

/** First run that ends after `at`. */
function firstRun(runs: Run[], at: number): number {
  let lo = 0;
  let hi = runs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (runs[mid]!.end <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The paragraph around a match: context never runs into the next heading or cell. */
function blockAround(index: Pick<SectionIndex, 'raw' | 'runs'>, m: RawMatch): [number, number] {
  const { runs } = index;
  let a = Math.min(firstRun(runs, m.start), runs.length - 1);
  let b = a;
  while (a > 0 && runs[a]!.gap !== 'block') a--;
  while (
    b + 1 < runs.length &&
    (runs[b + 1]!.gap !== 'block' || runs[b + 1]!.start < m.start + m.length)
  )
    b++;
  return [runs[a]?.start ?? 0, runs[b]?.end ?? index.raw.length];
}

const BEFORE_COLUMNS = 34;
const AFTER_COLUMNS = 96;

/** Longest end (or start) of `text` within `columns`, cut at a word when there is one near. */
function clip(
  text: string,
  columns: number,
  side: 'start' | 'end',
): { text: string; cut: boolean } {
  const chars = Array.from(text);
  if (side === 'end') chars.reverse();
  let width = 0;
  let n = 0;
  while (n < chars.length && width + charWidth(chars[n]!) <= columns)
    width += charWidth(chars[n++]!);
  if (n === chars.length) return { text, cut: false };
  if (chars[n] !== ' ') {
    // Back to the last space, unless that loses most of the context (long words, Chinese).
    const space = chars.lastIndexOf(' ', n - 1);
    if (space > n / 2) n = space;
  }
  const kept = chars.slice(0, n);
  if (side === 'end') kept.reverse();
  return { text: kept.join(''), cut: true };
}

/** Nothing from the raw offset `limit` on is quoted. */
export function excerptOf(index: SectionIndex, m: RawMatch, limit = Infinity): Excerpt {
  const end = m.start + m.length;
  const [from, stop] = blockAround(index, m);
  const to = Math.max(end, Math.min(stop, limit));
  // A few hundred raw characters are always enough for one excerpt; paragraphs can be huge.
  const before = clip(
    readingText(index, Math.max(from, m.start - 600), m.start).trimStart(),
    BEFORE_COLUMNS,
    'end',
  );
  const after = clip(
    readingText(index, end, Math.min(to, end + 1200)).trimEnd(),
    AFTER_COLUMNS,
    'start',
  );
  return {
    before: before.cut ? `…${before.text.trimStart()}` : before.text,
    match: readingText(index, m.start, end),
    after:
      after.cut || readingText(index, to, Math.min(stop, to + 1200)).trim()
        ? `${after.text.trimEnd()}…`
        : after.text,
  };
}

/** The whole paragraph around a match, as a quotation of it, cut off at `limit`. */
export function paragraphOf(index: SectionIndex, m: RawMatch, limit = Infinity): Excerpt {
  const end = m.start + m.length;
  const [from, stop] = blockAround(index, m);
  const to = Math.max(end, Math.min(stop, limit));
  const goesOn = readingText(index, to, stop, true).trim() !== '';
  const after = readingText(index, end, to, true).trimEnd();
  return {
    before: readingText(index, from, m.start, true).trimStart(),
    match: readingText(index, m.start, end, true),
    after: goesOn ? `${after}…` : after,
  };
}

/** With an ellipsis at both ends it stays within the 60 characters that are kept with a bookmark. */
const LINE_COLUMNS = 58;
/** A longer row of letters is no word that a line break can have cut. */
const LONGEST_WORD = 40;
const WORD_PART = /[\p{L}\p{M}\p{N}\u00ad'\u2019\u2010-]/u;

/** The words a place is known by: whole ones, from the one at `at` on, also into the next paragraph. */
export function lineAt(doc: Document, at: number): string {
  const text = buildSectionText(doc);
  const index = { raw: sectionString(text), runs: readingRuns(doc, text) };
  if (!index.runs.length) return '';
  const [block] = blockAround(index, { start: at, length: 0 });
  let from = at;
  const inWord = (ch: string | undefined) => !!ch && WORD_PART.test(ch) && charWidth(ch) === 1;
  if (inWord(index.raw[at])) while (from > block && inWord(index.raw[from - 1])) from--;
  if (at - from > LONGEST_WORD) from = at;
  const line = clip(readingText(index, from, from + 1200).trim(), LINE_COLUMNS, 'start');
  if (!line.text) return '';
  const before = readingText(index, block, from).trim() ? '…' : '';
  return `${before}${line.text.trimEnd()}${line.cut ? '…' : ''}`;
}
