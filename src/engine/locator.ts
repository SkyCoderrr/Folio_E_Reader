// @ts-expect-error -- pinned foliate JavaScript has no declarations (ADR-001)
import * as CFI from '../../vendor/foliate-js/epubcfi.js';
import type { Locator } from '@contract/types';
import { invoke } from '../ipc/commands';
import type { LocatorBridge } from './renderers/FlowRenderer';
import { withoutFalseEnd } from './renderers/flow/flowAnchor';
import { buildSectionText, offsetOfBoundary, rangeAtOffset } from './renderers/flow/sectionText';

/** Uses the identical UTF-16 body-text definition as FlowRenderer. */
export function charOffsetFromRange(range: Range): number {
  return offsetOfBoundary(
    buildSectionText(range.startContainer.ownerDocument!),
    range.startContainer,
    range.startOffset,
  );
}
export function resolveCharOffset(doc: Document, offset: number): Range {
  return rangeAtOffset(doc, buildSectionText(doc), offset);
}
/**
 * EPUB bridge. `sectionChars` returns the measured body-text length per section (null until the
 * book is measured): the basis of Locator.progress (one owner, see flowAnchor.locatorOf).
 */
export function createLocatorBridge(
  sectionCount: number,
  sectionChars: () => readonly number[] | null = () => null,
  contentsAnchors?: LocatorBridge['contentsAnchors'],
): LocatorBridge {
  return {
    sectionChars,
    contentsAnchors,
    globalCharOffset(index, offset) {
      const chars = sectionChars();
      if (!chars || index < 0 || index >= chars.length) return null;
      return chars.slice(0, index).reduce((a, b) => a + b, 0) + Math.min(chars[index]!, Math.max(0, offset));
    },
    cfiFromRange(index, range) {
      try {
        return CFI.joinIndir(CFI.fake.fromIndex(index), CFI.fromRange(range));
      } catch {
        return null;
      }
    },
    parseCfi(cfi) {
      try {
        const parts = CFI.parse(cfi);
        const sectionIndex = CFI.fake.toIndex(parts[0]);
        if (
          !Number.isInteger(sectionIndex) ||
          sectionIndex < 0 ||
          sectionIndex >= sectionCount ||
          parts.length !== 2
        )
          return null;
        return {
          sectionIndex,
          toRange(doc) {
            try {
              return CFI.toRange(doc, parts.slice(1));
            } catch {
              return null;
            }
          },
        };
      } catch {
        return null;
      }
    },
  };
}
export function parseLocator(value: unknown): Locator | undefined {
  if (!value || typeof value !== 'object') return;
  const p = value as Locator;
  const offset = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (
    !offset(p.sectionIndex) ||
    !offset(p.charOffset) ||
    !(p.globalCharOffset === null || offset(p.globalCharOffset)) ||
    !(p.cfi === null || (typeof p.cfi === 'string' && p.cfi.length <= 4096)) ||
    !Number.isFinite(p.progress) ||
    p.progress < 0 ||
    p.progress > 1 ||
    typeof p.snippet !== 'string' ||
    Array.from(p.snippet).length > 200
  )
    return;
  return withoutFalseEnd({
    sectionIndex: p.sectionIndex,
    cfi: p.cfi,
    charOffset: p.charOffset,
    globalCharOffset: p.globalCharOffset,
    progress: p.progress,
    snippet: p.snippet,
  });
}
export interface PositionStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: Locator, moved: boolean): Promise<unknown>;
}
const ipcStore: PositionStore = {
  get: (bookId) => invoke('position_get', { bookId }),
  set: (bookId, locator, moved) => invoke('position_save', { bookId, locator, moved }),
};
/** `moved`: the reader went there. Else it is the place on disk, as a new layout reports it. */
interface Unsaved {
  locator: Locator;
  moved: boolean;
}
/**
 * Places that are not known to be on disk yet, per book. A book closed while its position could not
 * be written (or was still being written) opens there again as long as the app runs, instead of at
 * the older place on disk, which reading on would then make final.
 */
const unsaved = new Map<string, Unsaved>();
export const unsavedPlaces = {
  /** Tests. */
  reset: (): void => unsaved.clear(),
};

/** One write in flight; newer pending positions replace older ones. Failures remain retryable. */
export class PositionPersistence {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: Unsaved | undefined;
  private flight: Promise<void> | undefined;
  constructor(
    readonly key: string,
    private store = ipcStore,
    private onError: (e: unknown) => void = console.warn,
  ) {}
  async restore() {
    const kept = unsaved.get(this.key);
    if (!kept) return parseLocator(await this.store.get(this.key));
    this.schedule(kept.locator);
    return kept.locator;
  }
  /** What is not on disk yet stays the reader's move, also when only the layout changed since. */
  private want(locator: Locator, moved: boolean) {
    this.pending = { locator: { ...locator }, moved: moved || !!unsaved.get(this.key)?.moved };
    unsaved.set(this.key, this.pending);
  }
  schedule(locator: Locator, moved = false) {
    this.want(locator, moved);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush().catch(this.onError);
    }, 1000);
  }
  async flush(locator?: Locator): Promise<void> {
    if (locator) this.want(locator, false);
    clearTimeout(this.timer);
    if (this.flight) {
      await this.flight;
      return this.flush();
    }
    if (!this.pending) return;
    const next = this.pending;
    this.pending = undefined;
    this.flight = this.store
      .set(this.key, next.locator, next.moved)
      .then(() => {
        if (unsaved.get(this.key) === next) unsaved.delete(this.key);
      })
      .catch((e) => {
        this.pending ??= next;
        throw e;
      });
    try {
      await this.flight;
    } finally {
      this.flight = undefined;
    }
    if (this.pending) await this.flush();
  }
}
