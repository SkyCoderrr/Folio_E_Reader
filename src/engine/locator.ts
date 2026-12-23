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
  set(key: string, value: Locator, read: boolean): Promise<unknown>;
}
const ipcStore: PositionStore = {
  get: (bookId) => invoke('position_get', { bookId }),
  set: (bookId, locator, read) => invoke('position_save', { bookId, locator, read }),
};
/** `read`: the reader read on to it. Else they were taken or turned back there, or only the layout changed. */
interface Unsaved {
  locator: Locator;
  read: boolean;
}
/**
 * Places that are not known to be on disk yet, per book, the latest last. A book closed while its
 * position could not be written (or was still being written) opens there again as long as the app
 * runs, instead of at the older place on disk, which reading on would then make final.
 *
 * A newer place takes the place of one of its own kind. One that was read to is written also when
 * the reader is taken elsewhere before that: it may have been the end of the book.
 */
const unsaved = new Map<string, Unsaved[]>();
const samePosition = (a: Locator, b: Locator): boolean =>
  (Object.keys(a) as (keyof Locator)[]).every((key) => a[key] === b[key]);
export const unsavedPlaces = {
  /** Tests. */
  reset: (): void => unsaved.clear(),
};

/** One write in flight. Failures remain retryable. */
export class PositionPersistence {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private flight: Promise<void> | undefined;
  constructor(
    readonly key: string,
    private store = ipcStore,
    private onError: (e: unknown) => void = console.warn,
  ) {}
  async restore() {
    const kept = unsaved.get(this.key)?.at(-1);
    if (!kept) return parseLocator(await this.store.get(this.key));
    this.schedule(kept.locator, kept.read);
    return kept.locator;
  }
  private want(locator: Locator, read: boolean) {
    const places = [...(unsaved.get(this.key) ?? [])];
    const last = places.at(-1);
    const same = !!last && samePosition(last.locator, locator);
    if (last && (same || last.read === read)) places.pop();
    places.push({ locator: { ...locator }, read: read || (same && last.read) });
    unsaved.set(this.key, places);
  }
  schedule(locator: Locator, read = false) {
    this.want(locator, read);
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
    const next = unsaved.get(this.key)?.[0];
    if (!next) return;
    this.flight = this.store.set(this.key, next.locator, next.read).then(() => {
      const left = (unsaved.get(this.key) ?? []).filter((place) => place !== next);
      if (left.length) unsaved.set(this.key, left);
      else unsaved.delete(this.key);
    });
    try {
      await this.flight;
    } finally {
      this.flight = undefined;
    }
    await this.flush();
  }
}
