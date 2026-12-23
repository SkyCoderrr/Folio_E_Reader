/**
 * State of the search panel when it looks for earlier mentions: the same query, but only in what
 * comes before one place in the book, and nothing that comes later is ever read, counted or named.
 *
 * That place is where the page shown starts. It is taken again, also when it is further back,
 * whenever words are typed, the reader goes elsewhere or the search is opened again; only reading
 * on beside the open panel leaves the list as it is. Two searches keep their place instead: the one
 * for selected words, and the one whose match the reader has gone to see. The panel names the place
 * whenever it is not that of the page (`here`).
 *
 * The matches are held from the latest one backwards. The list has the first appearance on top,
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
  /** The reader is at this match, or on the way to it: Enter goes on from there. */
  isAt?(hit: SearchHit): boolean;
  /** A place as a fraction of the book; null while that is not known. */
  progressAt?(place: TextPoint): number | null;
  /** Default 1000. */
  maxListed?: number;
}

const isBefore = (a: TextPoint, b: TextPoint) =>
  a.sectionIndex < b.sectionIndex ||
  (a.sectionIndex === b.sectionIndex && a.charOffset < b.charOffset);
const isSame = (a: TextPoint, b: TextPoint) =>
  a.sectionIndex === b.sectionIndex && a.charOffset === b.charOffset;
/** Not `push(...more)`: a single file can have more matches than a call takes arguments. */
function append<T>(to: T[], more: readonly T[]): void {
  for (const item of more) to.push(item);
}
const sameMatch = (a: SearchMatch, b: SearchMatch) =>
  a.sectionIndex === b.sectionIndex && a.charOffset === b.charOffset && a.length === b.length;

export class EarlierController implements BookSearch {
  readonly #searcher: BookSearcher;
  readonly #options: EarlierOptions;
  readonly #listeners = new Set<() => void>();
  #state: SearchState = {
    ...IDLE,
    earlier: { before: null, nothing: false, selected: false, here: true },
  };
  /** Where the running or finished search stops. */
  #before: TextPoint | null = null;
  #selected = false;
  /** It is where the page shown starts. */
  #here = true;
  /**
   * The reader has left the place for a match of this search: still 'at' the match, or reading 'on'
   * from there. Null: they never did, or went elsewhere since.
   */
  #away: 'at' | 'on' | null = null;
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
  /** The last step is called off by this. */
  #signal: AbortSignal | undefined;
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
    this.#here = !this.#selected;
    this.#away = null;
    this.#clear();
    this.#set({ ...IDLE, query });
    this.#start(query, 0);
  }

  /**
   * Other words are looked for up to the page shown, or up to the same place as the last ones while
   * the reader looks at a match of those.
   */
  setQuery = (query: string): void => {
    const needle = foldQuery(query);
    if (needle && needle === this.#searched) {
      this.#set({ query }); // only case, accents or spaces changed: same matches
      this.refresh();
      return;
    }
    this.#selected = false;
    if (this.#away !== 'at') {
      this.#away = null;
      this.#takePage();
    }
    this.#start(query, TYPING_MS);
  };

  /** The search is opened again, or the reader has gone elsewhere: up to the page shown by now. */
  refresh(): void {
    if (this.#selected || this.#away || !this.#takePage()) return;
    if (this.#state.status === 'idle' || this.#state.status === 'short') this.#set({});
    else this.#start(this.#state.query, 0);
  }

  /** The reader leaves for a place that is no match of this search. */
  leave(): void {
    this.#away = null;
  }

  /** The page shown has changed, or what is known of the book. */
  moved(visible: (hit: SearchHit) => boolean): void {
    const page = this.#options.position();
    const before = this.#before;
    if (!page || !before) return;
    const { active } = this.#state;
    if (!isBefore(page, before))
      this.#away = null; // back at the place, or past it
    else if (this.#away === 'at' && !(active && visible(active))) this.#away = 'on';
    this.#here = !this.#selected && isSame(page, before);
    const { earlier } = this.#state;
    if (earlier?.here !== this.#here || earlier.before !== this.#progress()) this.#set({});
  }

  /** Takes the start of the page shown as the place. False when it is that already. */
  #takePage(): boolean {
    const page = this.#options.position();
    if (!page) return false;
    const before = this.#before;
    this.#before = page;
    this.#here = true;
    if (before && isSame(before, page)) return false;
    // What stands after the new place goes at once, not when the first new match arrives.
    if (before && isBefore(page, before)) {
      this.#stop();
      this.#clear();
      const { query, status } = this.#state;
      this.#set({ ...IDLE, query, status });
    }
    return true;
  }

  /** The text was divided anew: the old place means nothing in it. Waits for `resume`. */
  suspend(query: string): void {
    this.#stop();
    this.#before = null;
    this.#selected = false;
    this.#here = true;
    this.#away = null;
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
  step = (dir: 1 | -1, signal?: AbortSignal): void => {
    if (this.#state.status !== 'searching' && this.#state.status !== 'done') return;
    if (this.#signal?.aborted) this.#going = null;
    this.#signal = signal;
    this.#wanted = dir;
    if (this.#timer !== undefined) void this.#run(this.#state.query);
    else this.#resolveStep();
  };

  #endStep(): void {
    this.#wanted = null;
    this.#going = null;
  }

  open = (hit: SearchHit): void => {
    this.#endStep();
    this.#away = 'at';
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
      } else append(this.#back, batch.matches.reverse());
      await this.#fill(signal);
      if (signal.aborted) return;
      if (this.#back.length + this.#head.length && performance.now() - published > PUBLISH_MS) {
        published = performance.now();
        this.#publish('searching', batch.progress, unread.size);
      }
    }
    if (signal.aborted) return;
    // Both ends have met: now the first one is known for certain, and what follows it can be listed.
    append(this.#back, this.#head.reverse());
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
    const to = Math.min(this.#back.length + (end ?? 0), 1 + this.#room);
    const next = this.#back.slice(1 + this.#rest.length, to);
    if (!next.length) return;
    const hits = await this.#describe(next, signal);
    if (signal?.aborted) return;
    append(this.#rest, hits);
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
    if (this.#signal?.aborted) this.#wanted = null;
    const dir = this.#wanted;
    if (!dir || this.#timer !== undefined) return;
    const done = this.#state.status === 'done';
    const total = this.#back.length + this.#head.length;
    if (!total) {
      if (done) this.#wanted = null;
      return;
    }
    const { active, activeIndex } = this.#state;
    let to: number;
    if (this.#going !== null) to = this.#going + dir;
    else if (active && (this.#options.isAt?.(active) ?? true)) to = activeIndex + dir;
    else {
      const next = this.#nextBack();
      if (next === total && !done) return; // the scan has not come back to the page yet
      to = dir > 0 ? next : next - 1;
    }
    if (to === total && (done || this.#first)) to = 0;
    // The first one can be known long before those just after it are.
    if (to < 0) to = done || this.#first ? total - 1 : to;
    const known = done || to < this.#back.length || (to === total - 1 && !!this.#first);
    if (to < 0 || !known || (!this.#back.length && to === 0)) return;
    this.#wanted = null;
    void this.#goTo(to, total);
  }

  /** Number of the latest match before the page shown; past the last one when there is none. */
  #nextBack(): number {
    const page = this.#options.position();
    if (!page || !this.#state.active) return 0; // none was opened: the latest one of all
    const i = this.#back.findIndex((match) => isBefore(match, page));
    return i < 0 ? this.#back.length + this.#head.length : i;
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
      if (signal?.aborted || this.#signal?.aborted || this.#going !== index) return;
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
    this.#endStep();
  }
  #progress(): number | null {
    return this.#before && (this.#options.progressAt?.(this.#before) ?? null);
  }
  #set(patch: Partial<SearchState>): void {
    this.#state = {
      ...this.#state,
      ...patch,
      earlier: {
        before: this.#progress(),
        nothing: this.#nothing,
        selected: this.#selected,
        here: this.#here,
      },
    };
    this.#listeners.forEach((fn) => fn());
  }
}
