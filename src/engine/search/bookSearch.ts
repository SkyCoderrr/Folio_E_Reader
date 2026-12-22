/**
 * Full-text search over a BookSource, one section at a time, off the DOM: nothing is mounted and
 * nothing is navigated. Results come in reading order as they are found; the generator yields to
 * input every few milliseconds and stops at once when its signal aborts.
 */
import type { Locator } from '@contract/types';
import type { BookSource } from '../book/BookSource';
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
  type Excerpt,
  type RawMatch,
  type SectionIndex,
} from './sectionIndex';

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
  /** Matches in this section, in reading order (possibly none). */
  hits: SearchHit[];
  /** Share of the book searched so far, 0..1. */
  progress: number;
  /** The section could not be read; its matches, if any, are missing. */
  failed: boolean;
  /** The hit limit was reached: this is the last batch and the book has more matches. */
  limited: boolean;
}

export interface SearchOptions {
  signal?: AbortSignal;
  /** Default 1000. */
  maxHits?: number;
}

export interface BookSearcherOptions {
  /** Measured body-text length per section (the basis of Locator.progress); null until known. */
  sectionChars?: () => readonly number[] | null;
}

export const MAX_HITS = 1000;
/** Folded sections kept for the next query, in characters (about 12 bytes each). */
const CACHE_CHARS = 3_000_000;
const SLICE_MS = 8;

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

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

  constructor(source: BookSource, options: BookSearcherOptions = {}) {
    this.#source = source;
    this.#chars = options.sectionChars ?? (() => null);
    this.#plan = planTocAnchors(source, source.toc);
  }

  async *search(
    query: string,
    options: SearchOptions = {},
  ): AsyncGenerator<SearchBatch, void, void> {
    const { signal, maxHits = MAX_HITS } = options;
    const needle = foldQuery(query);
    if (!needle || !isSearchable(query)) return;
    const { sections } = this.#source;
    const sizes = sections.map((s) => s.size);
    let left = maxHits;
    let yieldAt = 0; // the first slice starts after a pause: the keystroke paints first
    const breathe = async () => {
      if (performance.now() < yieldAt) return;
      await pause();
      yieldAt = performance.now() + SLICE_MS;
    };
    for (let i = 0; i < sections.length; i++) {
      await breathe();
      if (signal?.aborted) return;
      const batch: SearchBatch = {
        sectionIndex: i,
        hits: [],
        progress: i + 1 === sections.length ? 1 : bookProgress(sizes, i, 1),
        failed: false,
        limited: false,
      };
      try {
        const index = await this.#index(i);
        if (signal?.aborted) return;
        let place: Place | null = null;
        for (const match of matchesIn(index, needle)) {
          if (left === 0) {
            batch.limited = true;
            break;
          }
          left--;
          await breathe(); // a common word has hundreds of matches in one section
          if (signal?.aborted) return;
          place ??= this.#place();
          batch.hits.push(this.#hit(i, index, match, place));
        }
      } catch (error) {
        if (signal?.aborted) return;
        console.warn(`[search] section ${i}`, error);
        batch.failed = true;
      }
      yield batch;
      if (batch.limited) return;
    }
  }

  /** Frees the kept text; the searcher stays usable. */
  clear(): void {
    this.#cache.clear();
    this.#cached = 0;
  }

  async #index(i: number): Promise<SectionIndex> {
    const known = this.#cache.get(i);
    if (known) return known;
    const doc = await readSection(this.#source, i);
    const text = buildSectionText(doc);
    readTocOffsets(this.#plan, i, doc, text, this.#offsets);
    const index = indexSection(doc, text);
    if (this.#cached + index.raw.length <= CACHE_CHARS) {
      this.#cache.set(i, index);
      this.#cached += index.raw.length;
    }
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
    section: number,
    index: SectionIndex,
    match: RawMatch,
    { weights, spans }: Place,
  ): SearchHit {
    const { raw } = index;
    const { start, length } = match;
    const progress = Math.min(
      // 1 means "the end of the book" to the renderers, never "this line".
      1 - Number.EPSILON,
      bookProgress(weights, section, raw.length ? start / raw.length : 0),
    );
    // Renderers re-anchor to the snippet nearest to the offset. In repeated text ("哈哈哈哈…") that
    // can be a neighbour; the offset alone is exact, because this is the same file.
    const snippet = makeSnippet(raw.slice(start, start + SNIPPET_CHARS * 2));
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
      excerpt: excerptOf(index, match),
      tocKey: key,
      chapter: key === null ? null : tocLabelAt(this.#source.toc, key),
    };
  }
}

/**
 * The document of a section as the renderers show it. Broken XHTML parses to an error page until
 * the section has been loaded once: loading is what makes the EPUB reader fall back to HTML.
 */
export async function readSection(source: BookSource, index: number): Promise<Document> {
  const section = source.sections[index]!;
  const doc = await section.createDocument();
  if (!doc.getElementsByTagName('parsererror').length) return doc;
  await section.load();
  try {
    return await section.createDocument();
  } finally {
    section.unload();
  }
}
