/**
 * The passage kept beside the page: one at a time, for as long as the book is open. It is a copy in
 * plain values, so it stays readable whatever happens to the page it was taken from.
 */
import { toast } from 'sonner';
import type { Locator } from '@contract/types';
import type { BookSource } from '../../engine/book/BookSource';
import type { GoToTarget } from '../../engine/renderers/Renderer';
import { BookSearcher, type Excerpt, type SearchMatch } from '../../engine/search';
import type { NoteNode } from '../reader-parts/footnotes';

export interface Reference {
  /** "Note 3"; a passage is named by its place. */
  label?: string;
  text:
    | { kind: 'passage'; paragraphs: readonly string[] }
    | { kind: 'mention'; excerpt: Excerpt }
    | { kind: 'note'; content: readonly NoteNode[] };
  lang?: string;
  /** null while they are not known. */
  chapter: string | null;
  progress: number | null;
  /** 'looking': the text was divided anew, and the passage is being looked for in it. */
  target: GoToTarget | 'looking' | 'lost';
  /** The words at its place, to find it again (Passage.probe). Without them the place cannot move. */
  probe?: string;
}

export interface ReferenceState {
  /** Changes with each passage that is kept. */
  id: number;
  item: Reference | null;
  /** Where there is no room beside the page: whether it lies open over the text. */
  open: boolean;
}

/** A place as the renderers take it: the offset in this very file is exact, the snippet unneeded. */
export const textLocator = (
  at: { sectionIndex: number; charOffset: number },
  progress: number | null,
): Locator => ({
  sectionIndex: at.sectionIndex,
  cfi: null,
  charOffset: at.charOffset,
  globalCharOffset: null,
  progress: Math.min(progress ?? 0, 1 - Number.EPSILON), // 1 would be the end of the book
  snippet: '',
});

const TOAST = 'reference';

export class ReferenceShelf {
  #state: ReferenceState = { id: 0, item: null, open: false };
  readonly #listeners = new Set<() => void>();
  #source: BookSource | null = null;
  /** The text each passage was last placed in. */
  readonly #placedIn = new WeakMap<Reference, BookSource>();
  #abort: AbortController | null = null;

  getState = (): ReferenceState => this.#state;
  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => void this.#listeners.delete(fn);
  };

  keep = (item: Reference): void => {
    const before = this.#state.item;
    if (this.#source) this.#placedIn.set(item, this.#source);
    this.#put(item);
    if (before && JSON.stringify(before.text) !== JSON.stringify(item.text))
      toast('Reference replaced', {
        id: TOAST,
        action: { label: 'Undo', onClick: () => this.#put(before) },
      });
  };
  close = (): void => {
    toast.dismiss(TOAST); // its Undo would bring back something else than what was closed
    this.#put(null);
  };
  setOpen = (open: boolean): void => {
    if (open !== this.#state.open) this.#set({ open });
  };

  /** Another text (a TXT divided anew): a place in the old one means nothing in it. */
  useSource(source: BookSource): void {
    this.#source = source;
    if (this.#state.item) void this.#place(this.#state.item);
  }

  dispose(): void {
    this.#abort?.abort();
    this.#source = null;
    toast.dismiss(TOAST);
    this.#listeners.clear();
  }

  #put(item: Reference | null): void {
    this.#abort?.abort();
    this.#set({ id: this.#state.id + 1, item, open: false });
    if (item) void this.#place(item);
  }

  /** Finds the passage in the present text, unless its place is one in it already. */
  async #place(item: Reference): Promise<void> {
    const source = this.#source;
    if (!source || !item.probe || this.#placedIn.get(item) === source) return;
    this.#abort?.abort();
    const { signal } = (this.#abort = new AbortController());
    const settle = (patch: Partial<Reference>) => {
      if (signal.aborted) return;
      const moved = { ...item, ...patch };
      if (moved.target !== 'looking') this.#placedIn.set(moved, source);
      this.#set({ item: moved });
    };
    settle({ target: 'looking', chapter: null, progress: null });
    try {
      const searcher = new BookSearcher(source);
      const found: SearchMatch[] = [];
      for await (const batch of searcher.search(item.probe, { signal })) {
        found.push(...batch.matches);
        if (found.length > 1) break; // the same words twice: which one it was cannot be told
      }
      const [hit] = found.length === 1 ? await searcher.describe(found, signal) : [];
      settle(
        hit
          ? { target: hit.locator, chapter: hit.chapter, progress: hit.locator.progress }
          : { target: 'lost' },
      );
    } catch (error) {
      console.warn('[reader] reference', error);
      settle({ target: 'lost' });
    }
  }

  #set(patch: Partial<ReferenceState>): void {
    this.#state = { ...this.#state, ...patch };
    this.#listeners.forEach((fn) => fn());
  }
}
