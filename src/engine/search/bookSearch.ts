/**
 * Full-text search over a BookSource, one section at a time, off the DOM: nothing is mounted and
 * nothing is navigated. Matches come in reading order as they are found; the generator yields to
 * input every few milliseconds and stops at once when its signal aborts.
 *
 * A common word has tens of thousands of matches in a long novel. All of them are found, as bare
 * positions (SearchMatch); describe() adds the excerpt, chapter and locator to those that are shown.
 */
import type { Locator } from '@contract/types';
import type { BookSource } from '../book/BookSource';
import { readSection } from '../book/readSection';
import { bookProgress } from '../renderers/flow/flowMath';
import { buildSectionText } from '../renderers/flow/sectionText';
import { findNearestSnippet, makeSnippet, SNIPPET_CHARS } from '../renderers/flow/textOffsets';
import { planTocAnchors, readTocOffsets, type AnchorPlan } from '../../features/toc/tocOffsets';
import {
  buildTocSpans,
  chapterKeyFor,
  classifyToc,
  tocLabelAt,
  type TocSpan,
} from '../../features/toc/tocModel';
import { foldQuery, isSearchable } from './fold';
import {
  excerptOf,
  indexSection,
  matchesIn,
  paragraphOf,
  type Excerpt,
  type SectionIndex,
} from './sectionIndex';

/** Where a match is: UTF-16 offset in the section text (= Locator.charOffset) and length. */
export interface SearchMatch {
  sectionIndex: number;
  charOffset: number;
  length: number;
}

/** A place in the text: where an earlier-mentions search stops. */
export interface TextPoint {
  sectionIndex: number;
  charOffset: number;
}
const limitIn = (section: number, before?: TextPoint): number =>
  before?.sectionIndex === section ? before.charOffset : Infinity;

export interface SearchHit {
  /** Stable within the book: "section:offset". */
  id: string;
  /** For renderer.goTo: charOffset is the first character of the match. */
  locator: Locator;
  /** UTF-16 length of the match in the section text (same units as charOffset). */
  length: number;
  excerpt: Excerpt;
  /** TOC row key of the chapter ("2.0") and its label; null before the first chapter. */
  tocKey: string | null;
  chapter: string | null;
}

export interface SearchBatch {
  sectionIndex: number;
  /** All matches in this section, in reading order (possibly none). */
  matches: SearchMatch[];
  /** Share of the book searched so far, 0..1. */
  progress: number;
  /** The section could not be read; its matches, if any, are missing. */
  failed: boolean;
}

export interface SearchOptions {
  signal?: AbortSignal;
}

export interface BookSearcherOptions {
  /** Measured body-text length per section (the basis of Locator.progress); null until known. */
  sectionChars?: () => readonly number[] | null;
}

/** Folded sections kept for the next query, in characters (about 12 bytes each). */
const CACHE_CHARS = 3_000_000;
const SLICE_MS = 8;

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Lets input in when the current slice of work is used up. */
export function breather(): () => Promise<void> {
  let yieldAt = 0; // the first slice starts after a pause: the keystroke paints first
  return async () => {
    if (performance.now() < yieldAt) return;
    await pause();
    yieldAt = performance.now() + SLICE_MS;
  };
}

interface Place {
  weights: readonly number[];
  spans: TocSpan[];
}

/** One per open book. Keeps the folded text, so refining a query does not unzip the book again. */
export class BookSearcher {
  readonly #source: BookSource;
  readonly #chars: () => readonly number[] | null;
  readonly #plan: AnchorPlan;
  readonly #offsets = new Map<string, number>();
  readonly #cache = new Map<number, SectionIndex>();
  #cached = 0;
  /** The section read last, also when the cache is full: its matches are described next. */
  #latest: { i: number; index: SectionIndex } | null = null;

  constructor(source: BookSource, options: BookSearcherOptions = {}) {
    this.#source = source;
    this.#chars = options.sectionChars ?? (() => null);
    this.#plan = planTocAnchors(source, source.toc);
  }

  async *search(
    query: string,
    options: SearchOptions = {},
  ): AsyncGenerator<SearchBatch, void, void> {
    const { signal } = options;
    const needle = foldQuery(query);
    if (!needle || !isSearchable(query)) return;
    const { sections } = this.#source;
    const { sizes } = this;
    const breathe = breather();
    for (let i = 0; i < sections.length; i++) {
      await breathe();
      if (signal?.aborted) return;
      const batch: SearchBatch = {
        sectionIndex: i,
        matches: [],
        progress: i + 1 === sections.length ? 1 : bookProgress(sizes, i, 1),
        failed: false,
      };
      try {
        const index = await this.section(i);
        if (signal?.aborted) return;
        for (const { start, length } of matchesIn(index, needle))
          batch.matches.push({ sectionIndex: i, charOffset: start, length });
      } catch (error) {
        if (signal?.aborted) return;
        console.warn(`[search] section ${i}`, error);
        batch.failed = true;
      }
      yield batch;
    }
  }

  /**
   * What the list shows of these matches, in the same order. Rejects if a section is unreadable.
   * Nothing from `before` on is quoted.
   */
  async describe(
    matches: readonly SearchMatch[],
    signal?: AbortSignal,
    before?: TextPoint,
  ): Promise<SearchHit[]> {
    const hits: SearchHit[] = [];
    const breathe = breather();
    let index: SectionIndex | null = null;
    let section = -1;
    let place: Place | null = null;
    for (const match of matches) {
      await breathe();
      if (match.sectionIndex !== section || !index) {
        section = match.sectionIndex;
        index = await this.section(section);
        place = null; // reading a section measures where its chapters start
      }
      if (signal?.aborted) break;
      hits.push(this.#hit(match, index, (place ??= this.#place()), limitIn(section, before)));
    }
    return hits;
  }

  /** The whole paragraph a match is in, cut off at `before`. */
  async paragraph(match: SearchMatch, before?: TextPoint): Promise<Excerpt> {
    const index = await this.section(match.sectionIndex);
    return paragraphOf(
      index,
      { start: match.charOffset, length: match.length },
      limitIn(match.sectionIndex, before),
    );
  }

  /** Frees the kept text; the searcher stays usable. */
  clear(): void {
    this.#cache.clear();
    this.#cached = 0;
    this.#latest = null;
  }

  get sizes(): number[] {
    return this.#source.sections.map((s) => s.size);
  }

  /** The searchable text of a section; read from the book unless it is kept. */
  async section(i: number): Promise<SectionIndex> {
    const known = this.#latest?.i === i ? this.#latest.index : this.#cache.get(i);
    if (known) return known;
    const doc = await readSection(this.#source, i);
    const text = buildSectionText(doc);
    readTocOffsets(this.#plan, i, doc, text, this.#offsets);
    const index = indexSection(doc, text);
    if (this.#cached + index.raw.length <= CACHE_CHARS) {
      this.#cache.set(i, index);
      this.#cached += index.raw.length;
    }
    this.#latest = { i, index };
    return index;
  }

  /** Weights and TOC spans as they are known now (chars and fragments get measured on the way). */
  #place(): Place {
    const { sections, toc } = this.#source;
    const chars = this.#chars();
    const weights = chars?.length === sections.length ? chars : sections.map((s) => s.size);
    const spans = buildTocSpans(toc, {
      resolve: (href) => this.#source.resolveHref(href)?.index ?? null,
      weights,
      chapterKey: chapterKeyFor,
      offsets: this.#offsets,
    });
    return { weights, spans };
  }

  #hit(
    match: SearchMatch,
    index: SectionIndex,
    { weights, spans }: Place,
    limit: number,
  ): SearchHit {
    const { raw } = index;
    const { sectionIndex: section, charOffset: start, length } = match;
    const progress = Math.min(
      // 1 means "the end of the book" to the renderers, never "this line".
      1 - Number.EPSILON,
      bookProgress(weights, section, raw.length ? start / raw.length : 0),
    );
    // Renderers re-anchor to the snippet nearest to the offset. In repeated text ("哈哈哈哈…") that
    // can be a neighbour; the offset alone is exact, because this is the same file.
    const snippet = makeSnippet(raw.slice(start, Math.min(start + SNIPPET_CHARS * 2, limit)));
    const exact = findNearestSnippet(raw, snippet, start) === start;
    const key = classifyToc(spans, {
      sectionIndex: section,
      charOffset: start,
      progress,
    }).currentKey;
    return {
      id: `${section}:${start}`,
      locator: {
        sectionIndex: section,
        cfi: null,
        charOffset: start,
        // A TXT global offset counts source characters, which the generated HTML does not match
        // exactly; without it the renderers use sectionIndex + charOffset.
        globalCharOffset: null,
        progress,
        snippet: exact ? snippet : '',
      },
      length,
      excerpt: excerptOf(index, { start, length }, limit),
      tocKey: key,
      chapter: key === null ? null : tocLabelAt(this.#source.toc, key),
    };
  }
}
