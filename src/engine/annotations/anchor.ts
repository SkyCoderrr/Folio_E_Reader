/**
 * Whether a highlight is still where it was put, and where it went if not.
 *
 * An anchor is an offset in the text of one section. The file of an EPUB never changes, but a TXT is
 * divided anew with other chapter rules, joined lines or another encoding, and then an offset means
 * nothing by itself: the same words can stand there by chance. So a place counts only if the quoted
 * words are there *and* what stood around them. White space is not compared (joined lines change it),
 * nor is what is not on the reading line (ruby readings, hidden text, the numbers of notes).
 *
 * A note on the wrong passage is worse than one without a place: anything but one exact match that
 * cannot be mistaken leaves the highlight alone.
 */
import type { Annotation } from '@contract/types';
import type { BookSource } from '../book/BookSource';
import { readSection } from '../book/readSection';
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
}

export function readText(doc: Document, text: SectionText = buildSectionText(doc)): ReadText {
  const raw = sectionString(text);
  const at = new Uint32Array(raw.length);
  const kept: string[] = [];
  let n = 0;
  for (const run of readingRuns(doc, text)) {
    if (run.note) continue;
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
  return { chars: kept.join(''), at: at.subarray(0, n) };
}

/**
 * The words of a passage and what stands around them, for a new highlight: only what is on the
 * reading line, with a line break where the page has one. Null when there is nothing to read in it.
 */
export function quoteAt(
  doc: Document,
  text: SectionText,
  startChar: number,
  endChar: number,
): { quote: string; prefix: string; suffix: string } | null {
  const raw = sectionString(text);
  let line = '';
  let start = -1;
  let end = -1;
  for (const run of readingRuns(doc, text)) {
    if (run.note) continue;
    if (run.gap && line) line += '\n';
    if (start < 0 && run.end > startChar) start = line.length + Math.max(0, startChar - run.start);
    if (run.start < endChar) end = line.length + Math.min(run.end, endChar) - run.start;
    line += raw.slice(run.start, run.end);
  }
  if (start < 0 || end <= start || !squash(line.slice(start, end))) return null;
  return { quote: line.slice(start, end), ...contextAround(line, start, end) };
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
}
export const wanted = (a: Pick<Annotation, 'quote' | 'prefix' | 'suffix'>): Wanted => ({
  quote: squash(a.quote),
  prefix: squash(a.prefix),
  suffix: squash(a.suffix),
});

/** So much text that agrees cannot be chance; less will do where there is no more to compare. */
const EVIDENCE = 16;

/**
 * How surely the passage starts at `i`, where its words are.
 *  - 'sure': everything that can be compared on both sides agrees.
 *  - 'likely': one side agrees over a good length, the other does not: a heading was put in between,
 *    or taken away.
 */
function evidence(text: ReadText, i: number, { quote, prefix, suffix }: Wanted): 'sure' | 'likely' | null {
  const { chars } = text;
  const end = i + quote.length;
  const before = Math.min(prefix.length, i);
  const after = Math.min(suffix.length, chars.length - end);
  const left = chars.slice(i - before, i) === prefix.slice(prefix.length - before);
  const right = chars.slice(end, end + after) === suffix.slice(0, after);
  const enough = Math.min(EVIDENCE, prefix.length + suffix.length);
  // A long quotation is evidence by itself.
  if (left && right && (before + after >= enough || quote.length >= EVIDENCE * 2)) return 'sure';
  if ((left && before >= EVIDENCE) || (right && after >= EVIDENCE)) return 'likely';
  return null;
}

/** The passage is where its anchor says. */
export function holds(text: ReadText, anchor: { startChar: number; endChar: number }, want: Wanted): boolean {
  const from = indexAt(text, anchor.startChar);
  const to = indexAt(text, anchor.endChar);
  return want.quote !== '' && text.chars.slice(from, to) === want.quote && evidence(text, from, want) !== null;
}

export interface Found {
  sectionIndex: number;
  startChar: number;
  endChar: number;
}

/** Every place of the passage in one section. */
function placesIn(text: ReadText, want: Wanted, sectionIndex: number): { at: Found; sure: boolean }[] {
  const places: { at: Found; sure: boolean }[] = [];
  if (!want.quote) return places;
  for (let i = text.chars.indexOf(want.quote); i >= 0; i = text.chars.indexOf(want.quote, i + 1)) {
    const how = evidence(text, i, want);
    if (how)
      places.push({
        at: { sectionIndex, startChar: text.at[i]!, endChar: text.at[i + want.quote.length - 1]! + 1 },
        sure: how === 'sure',
      });
  }
  return places;
}

/**
 * Looks for passages in the whole book, in one pass, off the page. Null for one that is not there, or
 * that could be in more than one place. A section that cannot be read could hold the passage too, so
 * then nothing is certain: `complete` is false, and nobody should conclude that a passage is gone.
 */
export async function findPlaces(
  source: BookSource,
  wants: readonly Wanted[],
  signal: AbortSignal,
): Promise<{ found: (Found | null)[]; complete: boolean }> {
  const sure: Found[][] = wants.map(() => []);
  const likely: Found[][] = wants.map(() => []);
  let complete = true;
  const breathe = breather();
  for (let i = 0; i < source.sections.length; i++) {
    await breathe();
    if (signal.aborted) break;
    try {
      const text = readText(await readSection(source, i));
      wants.forEach((want, k) => {
        for (const place of placesIn(text, want, i)) (place.sure ? sure : likely)[k]!.push(place.at);
      });
    } catch (error) {
      console.warn(`[notes] section ${i}`, error);
      complete = false;
    }
  }
  const one = (places: Found[]) => (places.length === 1 ? places[0]! : null);
  return {
    found: wants.map((_, k) => (complete ? (sure[k]!.length ? one(sure[k]!) : one(likely[k]!)) : null)),
    complete,
  };
}
