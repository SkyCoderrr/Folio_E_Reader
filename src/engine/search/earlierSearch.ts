/**
 * Search in what comes before a place in the book, and in nothing else: the sections after it are
 * never read, and a match that reaches past it is none.
 *
 * It looks from both ends at once: backwards from the place, where the latest mention is, and
 * forwards from the start of the book until the first one is found. So the two that matter most
 * come early, and every section is still read only once.
 */
import type { BookSearcher, SearchMatch, TextPoint } from './bookSearch';
import { breather } from './bookSearch';
import { foldQuery, isSearchable } from './fold';
import { matchesIn } from './sectionIndex';

export interface EarlierBatch {
  sectionIndex: number;
  /** All matches of the section before the place, in reading order (possibly none). */
  matches: SearchMatch[];
  /**
   * 'back': the next section on the way back, so its matches follow those of the last such batch.
   * 'first': the section with the first match of the book, read from the other end; it comes once,
   * and 'back' then stops after the section behind it.
   */
  from: 'back' | 'first' | 'start';
  /** Share of the earlier text searched so far, 0..1. */
  progress: number;
  /** There is something to read in the part of the section before the place. */
  text: boolean;
  /** The section could not be read. */
  failed: boolean;
}

export async function* searchEarlier(
  searcher: BookSearcher,
  query: string,
  before: TextPoint,
  signal?: AbortSignal,
): AsyncGenerator<EarlierBatch, void, void> {
  const needle = foldQuery(query);
  if (!needle || !isSearchable(query)) return;
  const sizes = searcher.sizes.slice(0, before.sectionIndex + 1).map((n) => Math.max(1, n));
  const total = sizes.reduce((a, b) => a + b, 0);
  const breathe = breather();
  let done = 0;
  let low = 0; // the next section from the start
  let high = sizes.length - 1; // and the next one on the way back
  let first = false;
  let back = true;
  while (low <= high) {
    await breathe();
    if (signal?.aborted) return;
    const i = back ? high-- : low++;
    const batch: EarlierBatch = {
      sectionIndex: i,
      matches: [],
      from: back ? 'back' : 'start',
      progress: 0,
      text: false,
      failed: false,
    };
    try {
      const index = await searcher.section(i);
      const end = i === before.sectionIndex ? before.charOffset : index.raw.length;
      batch.text = index.runs.some((r) =>
        /\S/.test(index.raw.slice(r.start, Math.min(r.end, end))),
      );
      for (const { start, length } of matchesIn(index, needle)) {
        if (start + length > end) break;
        batch.matches.push({ sectionIndex: i, charOffset: start, length });
      }
    } catch (error) {
      console.warn(`[search] section ${i}`, error);
      batch.failed = true;
    }
    if (signal?.aborted) return;
    if (!back && batch.matches.length) {
      batch.from = 'first';
      first = true;
    }
    done += sizes[i]!;
    batch.progress = low > high ? 1 : done / total;
    yield batch;
    back = first || !back;
  }
}
