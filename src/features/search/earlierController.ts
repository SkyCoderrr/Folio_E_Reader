/**
 * State of the search panel when it looks for earlier mentions: the same query, but only in what
 * comes before one place in the book. That place is fixed when the search starts and stays the same
 * however the page moves or is laid out, so nothing that comes later is ever read, counted or named.
 *
 * Its matches are numbered from the latest one backwards. The list has the first appearance on top,
 * then the latest one and what lies between, newest first; stepping goes down that list.
 */
import {
  BookSearcher,
  foldQuery,
  isSearchable,
  searchEarlier,
  type Excerpt,
  type SearchHit,
  type SearchMatch,
  type SearchPaint,
  type TextPoint,
} from '../../engine/search';
import {
  addToGroups,
  IDLE,
  matchOf,
  MAX_LISTED,
  PUBLISH_MS,
  TYPING_MS,
  type BookSearch,
  type SearchGroup,
  type SearchState,
} from './searchController';

export interface EarlierOptions {
  open(hit: SearchHit): void;
  /** Where the page shown starts. */
  position(): TextPoint | null;
  /** A place as a fraction of the book; null while that is not known. */
  progressAt?(place: TextPoint): number | null;
  /** Default 1000. */
  maxListed?: number;
}

const isBefore = (a: TextPoint, b: TextPoint) =>
  a.sectionIndex < b.sectionIndex ||
  (a.sectionIndex === b.sectionIndex && a.charOffset < b.charOffset);
const sameMatch = (a: SearchMatch, b: SearchMatch) =>
  a.sectionIndex === b.sectionIndex && a.charOffset === b.charOffset && a.length === b.length;

export class EarlierController implements BookSearch {
  readonly #searcher: BookSearcher;
  readonly #options: EarlierOptions;
  readonly #listeners = new Set<() => void>();
  #state: SearchState = { ...IDLE, earlier: { before: null, nothing: false, selected: false } };
  /** Where the running or finished search stops. */
  #before: TextPoint | null = null;
  #selected = false;
  #nothing = false;
  /** From the latest one backwards, without a gap. */
  #back: SearchMatch[] = [];
  /** The matches of the section with the first one, in reading order, until #back has come to it. */
  #head: SearchMatch[] = [];
  #first: SearchHit | null = null;
  #latest: SearchHit | null = null;
  /** The described ones between the two: numbers 1, 2, … */
  #rest: SearchHit[] = [];
  #groups: SearchGroup[] = [];
  #room: number;
  #filling = Promise.resolve();
  #searched = '';
  #timer: ReturnType<typeof setTimeout> | undefined;
  #abort: AbortController | null = null;
  /** Enter was pressed before its match was found. */
  #wanted: 1 | -1 | null = null;
  /** The match a step is on its way to, while it is being described. */
  #going: number | null = null;

  constructor(searcher: BookSearcher, options: EarlierOptions) {
    this.#searcher = searcher;
    this.#options = options;
    this.#room = options.maxListed ?? MAX_LISTED;
  }

  getState = (): SearchState => this.#state;
  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => void this.#listeners.delete(fn);
  };

  /** Searches what comes before `before`: the start of a selection, or else of the page shown. */
  search(query: string, before?: TextPoint): void {
    this.#before = before ?? this.#options.position();
    this.#selected = before !== undefined;
    this.#clear();
    this.#set({ ...IDLE, query });
    this.#start(query, 0);
  }

  /** Other words. They are looked for up to the page shown, if that is further on by now. */
  setQuery = (query: string): void => {
    const needle = foldQuery(query);
    if (needle && needle === this.#searched) {
      this.#set({ query }); // only case, accents or spaces changed: same matches
      return;
    }
    const here = this.#options.position();
    if (here && (!this.#before || isBefore(this.#before, here))) this.#before = here;
    this.#selected = false;
    this.#start(query, TYPING_MS);
  };

  /** The text was divided anew: the old place means nothing in it. Waits for `resume`. */
  suspend(query: string): void {
    this.#stop();
    this.#before = null;
    this.#selected = false;
    this.#clear();
    this.#set({ ...IDLE, query, status: foldQuery(query) ? 'searching' : 'idle' });
  }

  /** The page is there again: the same words are looked for up to it. */
  resume(): void {
    if (!this.#before) this.search(this.#state.query);
  }

  retry = (): void => {
    if (this.#before && isSearchable(this.#state.query)) void this.#run(this.#state.query);
  };

  /** Further back (1), or towards the page (-1); from the first mention on to the latest. */
  step = (dir: 1 | -1): void => {
    if (this.#state.status !== 'searching' && this.#state.status !== 'done') return;
    this.#wanted = dir;
    if (this.#timer !== undefined) void this.#run(this.#state.query);
    else this.#resolveStep();
  };

  cancelStep = (): void => {
    this.#wanted = null;
    this.#going = null;
  };

  open = (hit: SearchHit): void => {
    this.cancelStep();
    this.#set({ active: hit, activeIndex: this.#indexOf(hit) });
    this.#options.open(hit);
  };

  /** Lists more of the oldest ones. */
  showMore = (): void => {
    this.#room += this.#options.maxListed ?? MAX_LISTED;
    void this.#fill().then(() => this.#publish(this.#state.status, this.#state.progress));
  };

  paintFor = (sectionIndex: number): Pick<SearchPaint, 'current' | 'others'> | null => {
    const others = [...this.#back, ...this.#head]
      .filter((m) => m.sectionIndex === sectionIndex)
      .sort((a, b) => a.charOffset - b.charOffset)
      .map(({ charOffset, length }) => ({ charOffset, length }));
    if (!others.length) return null;
    const { active } = this.#state;
    return {
      current:
        active?.locator.sectionIndex === sectionIndex
          ? { charOffset: active.locator.charOffset, length: active.length }
          : null,
      others,
    };
  };

  paragraph = (hit: SearchHit): Promise<Excerpt> =>
    this.#searcher.paragraph(matchOf(hit), this.#before ?? undefined);

  dispose(): void {
    this.#stop();
    this.#listeners.clear();
  }

  #start(query: string, delay: number): void {
    this.#stop();
    this.#searched = '';
    const needle = foldQuery(query);
    if (!needle || !isSearchable(query)) {
      this.#clear();
      this.#set({ ...IDLE, query, status: needle ? 'short' : 'idle' });
    } else if (delay) {
      // The old matches stay until the first new ones arrive: no flicker while typing.
      this.#set({ query, status: 'searching', progress: 0 });
      this.#timer = setTimeout(() => void this.#run(query), delay);
    } else void this.#run(query);
  }

  async #run(query: string): Promise<void> {
    const wanted = this.#wanted;
    this.#stop();
    this.#wanted = wanted;
    this.#clear();
    this.#set({ status: 'searching', progress: 0 });
    if (!this.#before) return; // no page yet: resume() goes on from here
    this.#searched = foldQuery(query);
    const abort = (this.#abort = new AbortController());
    const { signal } = abort;
    const unread = new Set<number>();
    let text = false;
    let published = -Infinity;
    for await (const batch of searchEarlier(this.#searcher, query, this.#before, signal)) {
      if (signal.aborted) return;
      if (batch.failed) unread.add(batch.sectionIndex);
      text ||= batch.text;
      if (batch.from === 'first') {
        const [first = null] = await this.#describe(batch.matches.slice(0, 1), signal);
        if (signal.aborted) return;
        this.#head = batch.matches;
        this.#first = first;
      } else this.#back.push(...batch.matches.reverse());
      await this.#fill(signal);
      if (signal.aborted) return;
      if (this.#back.length + this.#head.length && performance.now() - published > PUBLISH_MS) {
        published = performance.now();
        this.#publish('searching', batch.progress, unread.size);
      }
    }
    if (signal.aborted) return;
    // Both ends have met: now the first one is known for certain, and what follows it can be listed.
    this.#back.push(...this.#head.reverse());
    this.#head = [];
    this.#nothing = !text && !unread.size;
    if (!this.#first) {
      const [first = null] = await this.#describe(this.#back.slice(-1), signal);
      if (signal.aborted) return;
      this.#first = first;
    }
    if (this.#first && this.#rest.at(-1)?.id === this.#first.id) this.#unlistLast();
    await this.#fill(signal);
    if (signal.aborted) return;
    this.#publish('done', 1, unread.size);
  }

  /** Describes the matches that follow the listed ones, while there is room. One call at a time. */
  #fill(signal = this.#abort?.signal): Promise<void> {
    return (this.#filling = this.#filling.then(() => this.#describeMore(signal)));
  }
  async #describeMore(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return;
    const [newest] = this.#back;
    if (newest && !this.#latest) {
      const [latest = null] = await this.#describe([newest], signal);
      if (signal?.aborted) return;
      this.#latest = latest;
    }
    // The first one stands on top and is not listed again; it is the last of #back only at the end.
    const last = this.#back.at(-1);
    const end = this.#first && last && sameMatch(last, matchOf(this.#first)) ? -1 : undefined;
    const next = this.#back.slice(1, end).slice(this.#rest.length, this.#room);
    if (!next.length) return;
    const hits = await this.#describe(next, signal);
    if (signal?.aborted) return;
    this.#rest.push(...hits);
    addToGroups(this.#groups, hits);
  }

  /** Not in the list when their section cannot be read again (the file is gone). */
  async #describe(matches: SearchMatch[], signal?: AbortSignal): Promise<SearchHit[]> {
    try {
      return await this.#searcher.describe(matches, signal, this.#before ?? undefined);
    } catch (error) {
      console.warn('[search] earlier matches', error);
      return [];
    }
  }

  #unlistLast(): void {
    this.#rest.pop();
    const group = this.#groups.pop()!;
    if (group.hits.length > 1) this.#groups.push({ ...group, hits: group.hits.slice(0, -1) });
  }

  #publish(status: SearchState['status'], progress: number, failed = this.#state.failed): void {
    const { active } = this.#state;
    const first = this.#first;
    const latest = this.#latest?.id === first?.id ? null : this.#latest;
    const top: SearchGroup[] = [];
    if (first || latest)
      top.push({
        key: 'first',
        role: 'first',
        chapter: first?.chapter ?? null,
        hits: first ? [first] : [],
      });
    if (latest)
      top.push({ key: 'latest', role: 'latest', chapter: latest.chapter, hits: [latest] });
    const count = this.#back.length + this.#head.length;
    const activeIndex = active ? this.#indexOf(active) : -1;
    this.#set({
      groups: [...top, ...this.#groups],
      listedFrom: 0,
      listedCount: (first ? 1 : 0) + (latest ? 1 : 0) + this.#rest.length,
      count,
      status,
      progress,
      failed,
      activeIndex,
      active: activeIndex < 0 ? null : active,
    });
    this.#resolveStep();
  }

  /** Counted from the latest one backwards. */
  #indexOf(hit: SearchHit): number {
    const match = matchOf(hit);
    const i = this.#back.findIndex((m) => sameMatch(m, match));
    if (i >= 0) return i;
    const j = this.#head.findIndex((m) => sameMatch(m, match));
    return j < 0 ? -1 : this.#back.length + this.#head.length - 1 - j;
  }

  #resolveStep(): void {
    const dir = this.#wanted;
    if (!dir || this.#timer !== undefined) return;
    const done = this.#state.status === 'done';
    const total = this.#back.length + this.#head.length;
    if (!total) {
      if (done) this.#wanted = null;
      return;
    }
    const from = this.#going ?? this.#state.activeIndex;
    let to = from < 0 ? (dir > 0 ? 0 : -1) : from + dir;
    if (to === total && (done || this.#first)) to = 0;
    // The first one can be known long before those just after it are.
    if (to < 0) to = done || this.#first ? total - 1 : to;
    const known = done || to < this.#back.length || (to === total - 1 && !!this.#first);
    if (to < 0 || !known || (!this.#back.length && to === 0)) return;
    this.#wanted = null;
    void this.#goTo(to, total);
  }

  async #goTo(index: number, total: number): Promise<void> {
    this.#going = index;
    let hit: SearchHit | null | undefined;
    if (index === 0) hit = this.#latest;
    else if (index === total - 1) hit = this.#first;
    hit ??= this.#rest[index - 1];
    if (!hit) {
      const signal = this.#abort?.signal;
      const match = this.#back[index];
      hit = match && (await this.#describe([match], signal))[0];
      if (signal?.aborted || this.#going !== index) return;
    }
    if (hit) this.open(hit);
    else this.#going = null;
  }

  #clear(): void {
    this.#back = [];
    this.#head = [];
    this.#rest = [];
    this.#groups = [];
    this.#first = null;
    this.#latest = null;
    this.#nothing = false;
    this.#room = this.#options.maxListed ?? MAX_LISTED;
  }
  #stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#abort?.abort();
    this.#abort = null;
    this.cancelStep();
  }
  #set(patch: Partial<SearchState>): void {
    const at = this.#before;
    this.#state = {
      ...this.#state,
      ...patch,
      earlier: {
        before: at && (this.#options.progressAt?.(at) ?? null),
        nothing: this.#nothing,
        selected: this.#selected,
      },
    };
    this.#listeners.forEach((fn) => fn());
  }
}
