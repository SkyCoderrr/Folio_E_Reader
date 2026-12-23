/**
 * State of the in-book search panel: runs a BookSearcher for the typed query, groups what it finds
 * by chapter, and steps through the matches. Plain class (subscribe / getState), so the reader can
 * drive it from shortcuts while the panel is closed.
 *
 * Every match of the book is known and can be stepped to. The list holds a run of them (up to
 * `maxListed`): the first ones, or those around the current match.
 */
import type { BookSource } from '../../engine/book/BookSource';
import {
  BookSearcher,
  foldQuery,
  isSearchable,
  type Excerpt,
  type SearchHit,
  type SearchMatch,
  type SearchPaint,
} from '../../engine/search';

export interface SearchGroup {
  /** Unique in the list. */
  key: string;
  /** Earlier mentions: a match shown for itself. 'first' has no matches while it is looked for. */
  role?: 'first' | 'latest';
  /** Chapter label; null before the first chapter or without a table of contents. */
  chapter: string | null;
  hits: readonly SearchHit[];
}

export interface SearchState {
  query: string;
  /** 'short': the query is one letter, which is not searched. */
  status: 'idle' | 'short' | 'searching' | 'done';
  /** The listed matches: `listedCount` of them, from match number `listedFrom` (0-based). */
  groups: readonly SearchGroup[];
  listedFrom: number;
  listedCount: number;
  /** All matches in the book found so far. */
  count: number;
  /** Number of the current match among all of them, 0-based; -1 = none opened yet. */
  activeIndex: number;
  active: SearchHit | null;
  /** 0..1 while searching. */
  progress: number;
  /** Sections that could not be read. */
  failed: number;
  /** Set when only the text before a place in the book is searched. */
  earlier?: {
    /** That place as a fraction of the book; null when there is none yet, or it is not known. */
    before: number | null;
    /** Nothing can be read before it. */
    nothing: boolean;
    /** It is where the selected words stand that are looked for. */
    selected: boolean;
    /** It is where the page shown starts, so it can be called "this page". */
    here: boolean;
  };
}

/** What the search panel and the reading session need of a search: SearchController, EarlierController. */
export interface BookSearch {
  getState(): SearchState;
  subscribe(fn: () => void): () => void;
  setQuery(query: string): void;
  /** The next or previous match. Nothing is opened any more once `signal` is aborted. */
  step(dir: 1 | -1, signal?: AbortSignal): void;
  open(hit: SearchHit): void;
  showMore(dir: 1 | -1): void;
  retry(): void;
  paintFor(sectionIndex: number): Pick<SearchPaint, 'current' | 'others'> | null;
  /** The whole paragraph of a match, no further than the search itself goes. */
  paragraph(hit: SearchHit): Promise<Excerpt>;
  dispose(): void;
}

export interface TextPosition {
  sectionIndex: number;
  charOffset: number;
}

export interface SearchControllerOptions {
  /** Shows a match: goTo(hit.locator), then paint it. */
  open(hit: SearchHit): void;
  /** Where the page shown starts: Enter goes to the next match from here. */
  position?: () => TextPosition | null;
  /** The reader is at this match, or on the way to it: Enter goes to the next one from there. */
  isAt?: (hit: SearchHit) => boolean;
  sectionChars?: () => readonly number[] | null;
  /** Default 1000. */
  maxListed?: number;
  /** Shared with another search of the same book. */
  searcher?: BookSearcher;
}

export const IDLE: SearchState = {
  query: '',
  status: 'idle',
  groups: [],
  listedFrom: 0,
  listedCount: 0,
  count: 0,
  activeIndex: -1,
  active: null,
  progress: 0,
  failed: 0,
};
export const TYPING_MS = 160;
export const PUBLISH_MS = 100;
export const MAX_LISTED = 1000;

export const matchOf = ({ locator, length }: SearchHit): SearchMatch => ({
  sectionIndex: locator.sectionIndex,
  charOffset: locator.charOffset,
  length,
});

const before = (a: TextPosition, b: TextPosition) =>
  a.sectionIndex < b.sectionIndex ||
  (a.sectionIndex === b.sectionIndex && a.charOffset < b.charOffset);

/** Number of the first match at or after `at`; the length when there is none. */
function firstFrom(matches: readonly SearchMatch[], at: TextPosition): number {
  let lo = 0;
  let hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (before(matches[mid]!, at)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Appends to the last group in place of a rebuild: only that row group renders again. */
export function addToGroups(groups: SearchGroup[], hits: readonly SearchHit[]): void {
  let grown: SearchHit[] | null = null; // matches of the last group, once they are a new array
  for (const hit of hits) {
    const group = groups[groups.length - 1];
    const prev = group?.hits[group.hits.length - 1];
    const same =
      prev &&
      prev.tocKey === hit.tocKey &&
      // Without a table of contents each section is a group of its own.
      (hit.tocKey !== null || prev.locator.sectionIndex === hit.locator.sectionIndex);
    if (!group || !same) groups.push({ key: hit.id, chapter: hit.chapter, hits: (grown = []) });
    else if (!grown) groups[groups.length - 1] = { ...group, hits: (grown = [...group.hits]) };
    grown!.push(hit);
  }
}

export class SearchController implements BookSearch {
  readonly #searcher: BookSearcher;
  readonly #options: SearchControllerOptions;
  readonly #maxListed: number;
  readonly #listeners = new Set<() => void>();
  #state = IDLE;
  /** All matches of the running or finished search. */
  #matches: SearchMatch[] = [];
  /** The listed ones, #matches[#from] and on; #groups is built from them. */
  #hits: SearchHit[] = [];
  #from = 0;
  #groups: SearchGroup[] = [];
  /** Changes when the list starts elsewhere: what was being described for it is dropped. */
  #listing = 0;
  /** The list is being moved to another part of the matches, to open this one there (-1 = none). */
  #moving: number | null = null;
  /** The folded query #matches belong to. */
  #searched = '';
  #timer: ReturnType<typeof setTimeout> | undefined;
  #abort: AbortController | null = null;
  /** Enter was pressed before its match was found. */
  #wanted: 1 | -1 | null = null;
  /** The last step is called off by this: also a list on its way to its match then opens nothing. */
  #signal: AbortSignal | undefined;

  constructor(source: BookSource, options: SearchControllerOptions) {
    this.#searcher =
      options.searcher ?? new BookSearcher(source, { sectionChars: options.sectionChars });
    this.#options = options;
    this.#maxListed = options.maxListed ?? MAX_LISTED;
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
      this.#matches = [];
      this.#list(0, []);
      this.#set({ ...IDLE, query, status: needle ? 'short' : 'idle' });
      return;
    }
    // The old matches stay until the first new ones arrive: no flicker while typing.
    this.#searched = '';
    this.#set({ query, status: 'searching', progress: 0 });
    this.#timer = setTimeout(() => void this.#run(query), TYPING_MS);
  };

  /** Next (1) or previous (-1) match; wraps around the book. */
  step = (dir: 1 | -1, signal?: AbortSignal): void => {
    if (this.#state.status !== 'searching' && this.#state.status !== 'done') return;
    if (this.#signal?.aborted && this.#moving !== null) this.#moving = -1;
    this.#signal = signal;
    this.#wanted = dir;
    if (this.#timer !== undefined)
      void this.#run(this.#state.query); // Enter: no need to wait
    else this.#resolveStep();
  };

  open = (hit: SearchHit): void => {
    this.#wanted = null;
    if (this.#moving !== null) this.#stayListed();
    const at = this.#hits.indexOf(hit);
    this.#set({ ...this.#listed(), active: hit, activeIndex: at < 0 ? -1 : this.#from + at });
    this.#options.open(hit);
  };

  /** Lists the matches after (1) or before (-1) the listed ones. */
  showMore = (dir: 1 | -1): void => {
    const from = this.#from + (dir > 0 ? this.#hits.length : -this.#maxListed);
    if (from < this.#matches.length) void this.#moveList(Math.max(0, from), -1);
  };

  retry = (): void => {
    if (isSearchable(this.#state.query)) void this.#run(this.#state.query);
  };

  /** What to paint in a mounted section (null = nothing): pass to paintSearchHits. */
  paintFor = (sectionIndex: number): Pick<SearchPaint, 'current' | 'others'> | null => {
    const from = firstFrom(this.#matches, { sectionIndex, charOffset: 0 });
    const to = firstFrom(this.#matches, { sectionIndex: sectionIndex + 1, charOffset: 0 });
    if (from === to) return null;
    const { active } = this.#state;
    return {
      current:
        active?.locator.sectionIndex === sectionIndex
          ? { charOffset: active.locator.charOffset, length: active.length }
          : null,
      others: this.#matches
        .slice(from, to)
        .map(({ charOffset, length }) => ({ charOffset, length })),
    };
  };

  paragraph = (hit: SearchHit): Promise<Excerpt> => this.#searcher.paragraph(matchOf(hit));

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
    this.#matches = [];
    this.#list(0, []);
    const unread = new Set<number>();
    let published = -Infinity;
    const publish = (status: SearchState['status'], progress: number) => {
      published = performance.now();
      const { active } = this.#state;
      const activeIndex = active ? this.#indexOf(active) : -1;
      this.#set({
        ...this.#listed(),
        status,
        progress,
        failed: unread.size,
        activeIndex,
        active: activeIndex < 0 ? null : active,
      });
      this.#resolveStep();
    };
    this.#set({ status: 'searching', progress: 0 });
    for await (const batch of this.#searcher.search(query, { signal: abort.signal })) {
      if (this.#abort !== abort) return;
      if (batch.failed) unread.add(batch.sectionIndex);
      for (const match of batch.matches) this.#matches.push(match);
      await this.#fillList(abort.signal);
      if (this.#abort !== abort) return;
      if (this.#matches.length && performance.now() - published > PUBLISH_MS)
        publish('searching', batch.progress);
    }
    if (this.#abort !== abort) return;
    publish('done', 1);
    // The current match was kept from the last query and is not among the first ones.
    const { activeIndex } = this.#state;
    if (activeIndex >= 0 && this.#moving === null && !this.#hits[activeIndex - this.#from])
      await this.#moveList(this.#around(activeIndex), -1);
  }

  #indexOf(hit: SearchHit): number {
    const i = firstFrom(this.#matches, hit.locator as TextPosition);
    const match = this.#matches[i];
    return match?.sectionIndex === hit.locator.sectionIndex &&
      match.charOffset === hit.locator.charOffset &&
      match.length === hit.length
      ? i
      : -1;
  }

  #listed = (): Pick<SearchState, 'groups' | 'listedFrom' | 'listedCount' | 'count'> => ({
    groups: [...this.#groups],
    listedFrom: this.#from,
    listedCount: this.#hits.length,
    count: this.#matches.length,
  });
  #list(from: number, hits: SearchHit[]): void {
    this.#stayListed();
    this.#from = from;
    this.#hits = [];
    this.#groups = [];
    this.#append(hits);
  }
  /** Gives up on moving the list. */
  #stayListed(): void {
    this.#listing++;
    this.#moving = null;
  }
  /** Where a list that shows match number `index` starts: more of it lies ahead than behind. */
  #around = (index: number): number => Math.max(0, index - Math.floor(this.#maxListed / 4));

  /** Describes the matches that follow the listed ones, while there is room. */
  async #fillList(signal?: AbortSignal): Promise<void> {
    if (this.#moving !== null) return; // the new list takes what is there when it is made
    const listing = this.#listing;
    const from = this.#from + this.#hits.length;
    const next = this.#matches.slice(from, this.#from + this.#maxListed);
    if (!next.length) return;
    const hits = await this.#describe(next, signal);
    if (listing === this.#listing && from === this.#from + this.#hits.length) this.#append(hits);
  }

  /** Lists the matches from number `from`, then opens match number `open` (-1 = none). */
  async #moveList(from: number, open: number): Promise<void> {
    const listing = ++this.#listing;
    const signal = this.#signal;
    this.#moving = open;
    const hits = await this.#describe(this.#matches.slice(from, from + this.#maxListed));
    if (listing !== this.#listing) return;
    this.#list(from, hits);
    await this.#fillList(); // the search may have gone on meanwhile
    if (listing + 1 !== this.#listing) return;
    this.#set(this.#listed());
    const hit = this.#hits[open - from];
    if (open >= 0 && hit && !signal?.aborted) this.open(hit);
  }

  /** Not in the list when their section cannot be read again (the file is gone). */
  async #describe(matches: SearchMatch[], signal?: AbortSignal): Promise<SearchHit[]> {
    try {
      return await this.#searcher.describe(matches, signal);
    } catch (error) {
      console.warn('[search] matches', error);
      return [];
    }
  }

  #append(hits: readonly SearchHit[]): void {
    addToGroups(this.#groups, hits);
    for (const hit of hits) this.#hits.push(hit);
  }

  #resolveStep(): void {
    if (this.#signal?.aborted) this.#wanted = null;
    const dir = this.#wanted;
    if (!dir || this.#timer !== undefined) return;
    const done = this.#state.status === 'done';
    const total = this.#matches.length;
    if (!total) {
      if (done) this.#wanted = null;
      return;
    }
    let to: number;
    // Enter again while the list is on its way to the last target: go on from that one.
    const { active, activeIndex } = this.#state;
    const at = active && (this.#options.isAt?.(active) ?? true) ? activeIndex : -1;
    const current = this.#moving !== null && this.#moving >= 0 ? this.#moving : at;
    if (current >= 0) to = current + dir;
    else {
      const here = this.#options.position?.() ?? { sectionIndex: 0, charOffset: 0 };
      const ahead = firstFrom(this.#matches, here);
      if (ahead === total && !done) return; // the scan has not reached the reader yet
      to = dir > 0 ? ahead : ahead - 1;
    }
    if ((to < 0 || to >= total) && !done) return;
    this.#openAt((to + total) % total);
  }

  #openAt(index: number): void {
    this.#wanted = null;
    const hit = this.#moving === null ? this.#hits[index - this.#from] : undefined;
    if (hit) this.open(hit);
    else void this.#moveList(this.#around(index), index);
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
    this.#stayListed();
  }
  #set(patch: Partial<SearchState>): void {
    this.#state = { ...this.#state, ...patch };
    this.#listeners.forEach((fn) => fn());
  }
}
