/**
 * Whether a highlight is still where it was put, and where it went if not.
 *
 * An anchor is an offset in the text of one section. The file of an EPUB never changes, but a TXT is
 * divided anew with other chapter rules, joined lines or another encoding, and then an offset means
 * nothing by itself: the same words can stand there by chance. So a place counts only if the quoted
 * words are there *and* what stood around them. White space is not compared (joined lines change it),
 * nor is what is not on the reading line (ruby readings, hidden text, the numbers of notes).
 *
 * The file is read here without its stylesheets, so text that only a style hides is part of `prefix`
 * and `suffix` and of the text they are compared with. The quotation is what the reader saw, without
 * such text (passages/passage.ts), so whole pieces of the text may be missing from it.
 *
 * A note on the wrong passage is worse than one without a place: anything but one exact match that
 * cannot be mistaken leaves the highlight alone.
 */
import type { Annotation } from '@contract/types';
import type { BookSource } from '../book/BookSource';
import { readSection } from '../book/readSection';
import type { PageSize } from '../book/txtPlaces';
import { contextAround } from '../../ipc/annotationLimits';
import { buildSectionText, sectionString, type SectionText } from '../renderers/flow/sectionText';
import { breather } from '../search/bookSearch';
import { readingRuns } from '../search/sectionIndex';

const IGNORED = /[\s\u00ad\u200b\u2060\ufeff]+/g;
/** Text as it is compared. */
export const squash = (text: string): string => text.replace(IGNORED, '');

/** The reading text of a section without its white space, and where each character of it is. */
export interface ReadText {
  chars: string;
  /** Offset in the section text (= Locator.charOffset) for each UTF-16 unit of `chars`. */
  at: Uint32Array;
  /** Where in `chars` each text node starts. */
  pieces: number[];
  /** How long the section text itself is. */
  length: number;
}

export function readText(doc: Document, text: SectionText = buildSectionText(doc)): ReadText {
  const raw = sectionString(text);
  const at = new Uint32Array(raw.length);
  const kept: string[] = [];
  const pieces: number[] = [];
  let n = 0;
  for (const run of readingRuns(doc, text)) {
    if (run.note) continue;
    pieces.push(n);
    const piece = raw.slice(run.start, run.end);
    let from = 0;
    const keep = (to: number) => {
      if (to > from) kept.push(piece.slice(from, to));
      for (let i = from; i < to; i++) at[n++] = run.start + i;
    };
    for (const gap of piece.matchAll(IGNORED)) {
      keep(gap.index);
      from = gap.index + gap[0].length;
    }
    keep(piece.length);
  }
  return { chars: kept.join(''), at: at.subarray(0, n), pieces, length: raw.length };
}

/** What stands around a passage, for a new highlight: what is on the reading line, as it is compared. */
export function contextOf(
  doc: Document,
  text: SectionText,
  startChar: number,
  endChar: number,
): { prefix: string; suffix: string } {
  const raw = sectionString(text);
  let line = '';
  let start = -1;
  let end = 0;
  for (const run of readingRuns(doc, text)) {
    if (run.note) continue;
    if (run.gap && line) line += '\n';
    if (start < 0 && run.end > startChar) start = line.length + Math.max(0, startChar - run.start);
    if (run.start < endChar) end = line.length + Math.min(run.end, endChar) - run.start;
    line += raw.slice(run.start, run.end);
  }
  if (start < 0) start = line.length;
  return contextAround(line, start, Math.max(start, end));
}

/** The first character at or after an offset. */
function indexAt({ at }: ReadText, offset: number): number {
  let lo = 0;
  let hi = at.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at[mid]! < offset) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** What identifies a passage: its words and what stood around them, as they are compared. */
export interface Wanted {
  quote: string;
  prefix: string;
  suffix: string;
  /** Where paragraphs begin in all of that, counted from the start of the quotation. */
  breaks: number[];
}
export function wanted(a: Pick<Annotation, 'quote' | 'prefix' | 'suffix'>): Wanted {
  const lines = (a.prefix + a.quote + a.suffix).split('\n').map((line) => squash(line).length);
  const prefix = squash(a.prefix);
  let at = -prefix.length;
  const breaks = lines.slice(0, -1).map((length) => (at += length));
  return { quote: squash(a.quote), prefix, suffix: squash(a.suffix), breaks };
}

/** So much text that agrees cannot be chance; less will do where there is no more to compare. */
const EVIDENCE = 16;

/** How well what is around a place agrees with what stood around the passage. */
export interface Evidence {
  /**
   *  - true: everything that can be compared on both sides agrees;
   *  - false: one side agrees over a good length, the other does not: a heading was put in between, or
   *    taken away.
   */
  sure: boolean;
  /** Over how many characters. At the edge of a section there is less to compare. */
  agreed: number;
}
interface Around {
  before: string;
  after: string;
}
/** What is missing at the edge of a section is not known: that is no difference. */
export function compare(now: Around, old: Around): Evidence {
  const before = Math.min(now.before.length, old.before.length);
  const after = Math.min(now.after.length, old.after.length);
  const left = now.before.endsWith(old.before.slice(old.before.length - before));
  const right = now.after.startsWith(old.after.slice(0, after));
  return left && right
    ? { sure: true, agreed: before + after }
    : { sure: false, agreed: Math.max(left ? before : 0, right ? after : 0) };
}
/** One side alone agrees over so much that the other can differ. */
export const isLikely = ({ sure, agreed }: Evidence): boolean => sure || agreed >= EVIDENCE;

function evidence(
  { chars }: ReadText,
  from: number,
  to: number,
  { quote, prefix, suffix }: Wanted,
): Evidence | null {
  const now = {
    before: chars.slice(Math.max(0, from - prefix.length), from),
    after: chars.slice(to, to + suffix.length),
  };
  const how = compare(now, { before: prefix, after: suffix });
  if (!isLikely(how)) return null;
  const enough = Math.min(EVIDENCE, prefix.length + suffix.length);
  // A long quotation is evidence by itself.
  return how.agreed >= enough || quote.length >= EVIDENCE * 2 ? how : null;
}

/** The text of [from, to) is `quote` when some of its pieces, which a style hides, are left out. */
function readsAs({ chars, pieces }: ReadText, from: number, to: number, quote: string): boolean {
  if (quote.length >= to - from) return false;
  let reached = new Set([0]);
  let i = pieces.findLastIndex((at) => at <= from);
  for (let at = from; at < to; i++) {
    const end = Math.min(to, pieces[i + 1] ?? to);
    const piece = chars.slice(at, end);
    const next = new Set(reached);
    for (const n of reached) if (quote.startsWith(piece, n)) next.add(n + piece.length);
    reached = next;
    at = end;
  }
  return reached.has(quote.length);
}

/** The passage is where its anchor says. */
export function holds(
  text: ReadText,
  anchor: { startChar: number; endChar: number },
  want: Wanted,
): boolean {
  if (!want.quote) return false;
  const from = indexAt(text, anchor.startChar);
  const to = indexAt(text, anchor.endChar);
  const around = evidence(text, from, to, want);
  if (text.chars.slice(from, to) === want.quote) return around !== null;
  return !!around?.sure && readsAs(text, from, to, want.quote);
}

export interface Found {
  sectionIndex: number;
  startChar: number;
  endChar: number;
}
export interface Candidate<T = Found> extends Evidence {
  at: T;
  /** In and around the passage paragraphs begin elsewhere than before: lines are joined in another way. */
  relined: boolean;
}

/** Whether paragraphs begin at other places between `from` and `to`: what is beyond is not known. */
export function isRelined(
  now: readonly number[],
  old: readonly number[],
  from: number,
  to: number,
): boolean {
  const inside = (breaks: readonly number[]) => breaks.filter((at) => at > from && at < to).join();
  return inside(now) !== inside(old);
}

/** Every place of the passage in one section. */
function placesIn(text: ReadText, want: Wanted, sectionIndex: number): Candidate[] {
  const places: Candidate[] = [];
  if (!want.quote) return places;
  for (let i = text.chars.indexOf(want.quote); i >= 0; i = text.chars.indexOf(want.quote, i + 1)) {
    const end = i + want.quote.length;
    const how = evidence(text, i, end, want);
    if (how)
      places.push({
        ...how,
        relined: isRelined(
          text.pieces,
          want.breaks.map((at) => at + i),
          Math.max(0, i - want.prefix.length),
          Math.min(text.chars.length, end + want.suffix.length),
        ),
        at: { sectionIndex, startChar: text.at[i]!, endChar: text.at[end - 1]! + 1 },
      });
  }
  return places;
}

/**
 * The places that could be the one. A place where everything agrees counts for more than one where a
 * side differs, but not when it agrees over no more text: next to the end of a section hardly
 * anything is left that could differ.
 */
function likeliest<T>(places: readonly Candidate<T>[]): readonly Candidate<T>[] {
  const most = Math.max(...places.map((p) => (p.sure ? p.agreed : 0)));
  const some = places.some((p) => p.sure);
  return places.filter((p) => p.sure || !some || p.agreed >= most);
}

/**
 * Looks for passages in the whole book, in one pass, off the page: for each the places that look like
 * it. A section that cannot be read could hold the passage too, so as long as there are such sections
 * (`unread`) nothing is certain, and nobody should conclude that a passage is gone.
 */
export async function findPlaces(
  source: BookSource,
  wants: readonly Wanted[],
  signal: AbortSignal,
): Promise<{ found: Candidate[][]; pages: PageSize[]; unread: number[] }> {
  const found: Candidate[][] = wants.map(() => []);
  const pages: PageSize[] = [];
  const unread: number[] = [];
  const breathe = breather();
  for (let i = 0; i < source.sections.length; i++) {
    await breathe();
    if (signal.aborted) break;
    try {
      const text = readText(await readSection(source, i));
      pages[i] = { chars: text.length, inked: text.chars.length };
      wants.forEach((want, k) => found[k]!.push(...placesIn(text, want, i)));
    } catch (error) {
      if (signal.aborted) break;
      console.warn(`[notes] section ${i}`, error);
      unread.push(i);
    }
  }
  return { found, pages, unread };
}

/**
 * The one place, of those where the passage `canBe` for all that is known of where it was (a chapter
 * can be in the file twice). Null when none is left, or when several look the same: no guess is made.
 * How far off a place can be depends on whether lines were joined in another way since (`relined`).
 * That can have happened out of sight, so a single place gets the benefit of the doubt. Of several,
 * only those where it is seen do.
 */
export function thePlace<T>(
  places: readonly Candidate<T>[],
  canBe: (place: T, relined: boolean) => boolean = () => true,
): T | null {
  let likely = likeliest(places.filter(({ at }) => canBe(at, true)));
  if (likely.length > 1) likely = likely.filter(({ at, relined }) => relined || canBe(at, false));
  return likely.length === 1 ? likely[0]!.at : null;
}
