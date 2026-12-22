/**
 * State of the in-book search panel: runs a BookSearcher for the typed query, groups what it finds
 * by chapter, and steps through the matches. Plain class (subscribe / getState), so the reader can
 * drive it from shortcuts while the panel is closed.
 */
import type { BookSource } from '../../engine/book/BookSource';
import {
  BookSearcher,
  foldQuery,
  isSearchable,
  type SearchHit,
  type SearchPaint,
} from '../../engine/search';

export interface SearchGroup {
  /** Unique in the list. */
  key: string;
  /** Chapter label; null before the first chapter or without a table of contents. */
  chapter: string | null;
  hits: readonly SearchHit[];
}

export interface SearchState {
  query: string;
  /** 'short': the query is one letter, which is not searched. */
  status: 'idle' | 'short' | 'searching' | 'done';
  groups: readonly SearchGroup[];
  count: number;
  /** Position of the current match in the list, 0-based; -1 = none opened yet. */
  activeIndex: number;
  active: SearchHit | null;
  /** 0..1 while searching. */
  progress: number;
  /** More matches than the list holds. */
  limited: boolean;
  /** Sections that could not be read. */
  failed: number;
}

export interface TextPosition {
  sectionIndex: number;
  charOffset: number;
}

export interface SearchControllerOptions {
  /** Shows a match: goTo(hit.locator), then paint it. */
  open(hit: SearchHit): void;
  /** Where the reader is now: the first Enter goes to the next match from here. */
  position?: () => TextPosition | null;
  sectionChars?: () => readonly number[] | null;
  maxHits?: number;
}

const IDLE: SearchState = {
  query: '',
  status: 'idle',
  groups: [],
  count: 0,
  activeIndex: -1,
  active: null,
  progress: 0,
  limited: false,
  failed: 0,
};
const TYPING_MS = 160;
const PUBLISH_MS = 100;

const before = (a: TextPosition, b: TextPosition) =>
  a.sectionIndex < b.sectionIndex ||
  (a.sectionIndex === b.sectionIndex && a.charOffset < b.charOffset);

export class SearchController {
  readonly #searcher: BookSearcher;
  readonly #options: SearchControllerOptions;
  readonly #listeners = new Set<() => void>();
  #state = IDLE;
  /** Matches of the running or finished search; the published groups are built from them. */
  #hits: SearchHit[] = [];
  #groups: SearchGroup[] = [];
  /** The folded query #hits belong to. */
  #searched = '';
  #timer: ReturnType<typeof setTimeout> | undefined;
  #abort: AbortController | null = null;
  /** Enter was pressed before its match was found. */
  #wanted: 1 | -1 | null = null;

  constructor(source: BookSource, options: SearchControllerOptions) {
    this.#searcher = new BookSearcher(source, { sectionChars: options.sectionChars });
    this.#options = options;
  }

  getState = (): SearchState => this.#state;
  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => void this.#listeners.delete(fn);
  };

  setQuery = (query: string): void => {
    const needle = foldQuery(query);
    if (needle && needle === this.#searched) {
      this.#set({ query }); // only case, accents or spaces changed: same matches
      return;
    }
    this.#stop();
    if (!needle || !isSearchable(query)) {
      this.#searched = '';
      this.#hits = [];
      this.#set({ ...IDLE, query, status: needle ? 'short' : 'idle' });
      return;
    }
    // The old matches stay until the first new ones arrive: no flicker while typing.
    this.#searched = '';
    this.#set({ query, status: 'searching', progress: 0 });
    this.#timer = setTimeout(() => void this.#run(query), TYPING_MS);
  };

  /** Next (1) or previous (-1) match; wraps around the book. */
  step = (dir: 1 | -1): void => {
    if (this.#state.status !== 'searching' && this.#state.status !== 'done') return;
    this.#wanted = dir;
    if (this.#timer !== undefined)
      void this.#run(this.#state.query); // Enter: no need to wait
    else this.#resolveStep();
  };

  open = (hit: SearchHit): void => {
    this.#wanted = null;
    this.#set({ active: hit, activeIndex: this.#hits.indexOf(hit) });
    this.#options.open(hit);
  };

  retry = (): void => {
    if (isSearchable(this.#state.query)) void this.#run(this.#state.query);
  };

  /** What to paint in a mounted section (null = nothing): pass to paintSearchHits. */
  paintFor = (sectionIndex: number): Pick<SearchPaint, 'current' | 'others'> | null => {
    const { active, groups } = this.#state;
    const inSection = groups
      .flatMap((g) => g.hits)
      .filter((h) => h.locator.sectionIndex === sectionIndex);
    if (!inSection.length) return null;
    const span = (h: SearchHit) => ({ charOffset: h.locator.charOffset, length: h.length });
    return {
      current: active?.locator.sectionIndex === sectionIndex ? span(active) : null,
      others: inSection.map(span),
    };
  };

  dispose(): void {
    this.#stop();
    this.#listeners.clear();
    this.#searcher.clear();
  }

  async #run(query: string): Promise<void> {
    const wanted = this.#wanted;
    this.#stop();
    this.#wanted = wanted;
    const abort = (this.#abort = new AbortController());
    this.#searched = foldQuery(query);
    this.#hits = [];
    this.#groups = [];
    let failed = 0;
    let published = -Infinity;
    const publish = (status: SearchState['status'], progress: number, limited: boolean) => {
      published = performance.now();
      const { active } = this.#state;
      const activeIndex = active
        ? this.#hits.findIndex((h) => h.id === active.id && h.length === active.length)
        : -1;
      this.#set({
        status,
        progress,
        limited,
        failed,
        activeIndex,
        active: this.#hits[activeIndex] ?? null,
        groups: [...this.#groups],
        count: this.#hits.length,
      });
      this.#resolveStep();
    };
    this.#set({ status: 'searching', progress: 0 });
    let last = { progress: 0, limited: false };
    for await (const batch of this.#searcher.search(query, {
      signal: abort.signal,
      maxHits: this.#options.maxHits,
    })) {
      if (this.#abort !== abort) return;
      if (batch.failed) failed++;
      this.#append(batch.hits);
      last = batch;
      if (this.#hits.length && performance.now() - published > PUBLISH_MS)
        publish('searching', batch.progress, false);
    }
    if (this.#abort !== abort) return;
    this.#abort = null;
    publish('done', 1, last.limited);
  }

  /** Appends to the last group in place of a rebuild: only that row group renders again. */
  #append(hits: readonly SearchHit[]): void {
    for (const hit of hits) {
      const group = this.#groups[this.#groups.length - 1];
      const prev = group?.hits[group.hits.length - 1];
      const same =
        prev &&
        prev.tocKey === hit.tocKey &&
        // Without a table of contents each section is a group of its own.
        (hit.tocKey !== null || prev.locator.sectionIndex === hit.locator.sectionIndex);
      if (group && same)
        this.#groups[this.#groups.length - 1] = { ...group, hits: [...group.hits, hit] };
      else this.#groups.push({ key: hit.id, chapter: hit.chapter, hits: [hit] });
      this.#hits.push(hit);
    }
  }

  #resolveStep(): void {
    const dir = this.#wanted;
    const { status, activeIndex, count } = this.#state;
    if (!dir || this.#timer !== undefined) return;
    const done = status === 'done';
    const hits = this.#hits.slice(0, count);
    if (!hits.length) {
      if (done) this.#wanted = null;
      return;
    }
    let to: number;
    if (activeIndex >= 0) to = activeIndex + dir;
    else {
      const here = this.#options.position?.() ?? { sectionIndex: 0, charOffset: 0 };
      const ahead = hits.findIndex((h) => !before(h.locator, here));
      if (ahead < 0 && !done) return; // the scan has not reached the reader yet
      to = ahead < 0 ? (dir > 0 ? hits.length : hits.length - 1) : dir > 0 ? ahead : ahead - 1;
    }
    if ((to < 0 || to >= hits.length) && !done) return;
    this.open(hits[(to + hits.length) % hits.length]!);
  }

  #clearTimer(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
  #stop(): void {
    this.#clearTimer();
    this.#abort?.abort();
    this.#abort = null;
    this.#wanted = null;
  }
  #set(patch: Partial<SearchState>): void {
    this.#state = { ...this.#state, ...patch };
    this.#listeners.forEach((fn) => fn());
  }
}
