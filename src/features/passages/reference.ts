/**
 * The passage kept beside the page: one at a time, for as long as the book is open. It is a copy in
 * plain values, so it stays readable whatever happens to the page it was taken from.
 */
import { toast } from 'sonner';
import type { Locator } from '@contract/types';
import type { BookSource } from '../../engine/book/BookSource';
import type { GoToTarget } from '../../engine/renderers/Renderer';
import type { Excerpt } from '../../engine/search';
import type { NoteNode } from '../reader-parts/footnotes';
import { relocate, remember, type Remembered } from './relocate';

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
  /**
   * The text was divided anew: the passage is being looked for in it ('looking'), its words are not
   * there ('lost'), or they are in several places that look the same ('unsure').
   */
  target: GoToTarget | 'looking' | 'lost' | 'unsure';
  /** The words at its place, to find it again (Passage.probe). Without them the place cannot move. */
  probe?: string;
}

export interface ReferenceState {
  /** Changes with each passage that is kept. */
  id: number;
  item: Reference | null;
  /** Where there is no room beside the page: whether it lies open over the text. */
  open: boolean;
  /** It was opened from the keyboard: the card takes the focus. */
  byKey: boolean;
  /** No room beside the page, not even for a tab: the title bar has the button for it. */
  inBar: boolean;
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
const isPlace = (target: Reference['target']): target is Locator =>
  typeof target === 'object' && 'charOffset' in target;

export class ReferenceShelf {
  #state: ReferenceState = { id: 0, item: null, open: false, byKey: false, inBar: false };
  readonly #listeners = new Set<() => void>();
  #source: BookSource | null = null;
  /** The text each passage was last placed in. */
  readonly #placedIn = new WeakMap<Reference, BookSource>();
  /** What tells its place from others with the same words. Only a TXT is ever divided anew. */
  readonly #remembered = new WeakMap<Reference, Promise<Remembered | null>>();
  readonly #show: () => void;
  #abort: AbortController | null = null;

  /** `show`: opens it over the text, and closes what lies there. */
  constructor(show?: () => void) {
    this.#show = show ?? (() => this.setOpen(true));
  }

  getState = (): ReferenceState => this.#state;
  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => void this.#listeners.delete(fn);
  };

  keep = (item: Reference): void => {
    const before = this.#state.item;
    if (this.#source) {
      this.#placedIn.set(item, this.#source);
      if (this.#source.format === 'txt' && item.probe && isPlace(item.target))
        this.#remembered.set(item, remember(this.#source, item.target));
    }
    this.#put(item);
    if (before && JSON.stringify(before.text) !== JSON.stringify(item.text))
      toast('Reference replaced', {
        id: TOAST,
        action: { label: 'Undo', onClick: () => this.#put(before) },
      });
    else if (this.#state.inBar)
      // Nothing of it is on the page: say where it went.
      toast('Kept as a reference', { id: TOAST, action: { label: 'Show', onClick: this.#show } });
  };
  close = (): void => {
    toast.dismiss(TOAST); // its Undo would bring back something else than what was closed
    this.#put(null);
  };
  setOpen = (open: boolean, byKey = false): void => {
    if (open !== this.#state.open) this.#set({ open, byKey });
  };
  setInBar = (inBar: boolean): void => {
    if (inBar !== this.#state.inBar) this.#set({ inBar });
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
    const settle = (patch: Partial<Reference>, remembered = this.#remembered.get(item)) => {
      if (signal.aborted) return;
      const moved = { ...item, ...patch };
      if (moved.target !== 'looking') this.#placedIn.set(moved, source);
      if (remembered) this.#remembered.set(moved, remembered);
      this.#set({ item: moved });
    };
    settle({ target: 'looking', chapter: null, progress: null });
    try {
      const old = (await this.#remembered.get(item)) ?? null;
      const found = await relocate(source, item.probe, old, signal);
      if (typeof found === 'string') return settle({ target: found });
      const { locator, chapter } = found.hit;
      settle(
        { target: locator, chapter, progress: locator.progress },
        Promise.resolve(found.remembered),
      );
    } catch (error) {
      console.warn('[reader] reference', error);
      settle({ target: 'unsure' }); // its section cannot be read
    }
  }

  #set(patch: Partial<ReferenceState>): void {
    this.#state = { ...this.#state, ...patch };
    this.#listeners.forEach((fn) => fn());
  }
}
