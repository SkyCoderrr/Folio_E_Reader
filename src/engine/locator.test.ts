// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  charOffsetFromRange,
  createLocatorBridge,
  parseLocator,
  PositionPersistence,
  unsavedPlaces,
  resolveCharOffset,
} from './locator';
import type { Locator } from '@contract/types';
import { buildSectionText } from './renderers/flow/sectionText';
const position = (charOffset = 0): Locator => ({
  sectionIndex: 2,
  charOffset,
  cfi: null,
  globalCharOffset: null,
  progress: 0.25,
  snippet: 'hello',
});
afterEach(() => {
  vi.useRealTimers();
  unsavedPlaces.reset();
});
describe('locator serialization and resolution (jsdom has no line layout)', () => {
  it('round trips 20 seeded random UTF-16 positions through vendor CFIs', () => {
    const doc = new DOMParser().parseFromString(
      '<html><head><title>excluded</title></head><body><p>Hello 世界😀 <em>nested text</em></p><p>Another paragraph with words.</p><script>excluded</script></body></html>',
      'text/html',
    );
    const bridge = createLocatorBridge(5);
    let seed = 7;
    for (let i = 0; i < 20; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const offset = seed % buildSectionText(doc).total;
      const range = resolveCharOffset(doc, offset);
      const cfi = bridge.cfiFromRange!(2, range)!;
      expect(cfi).toMatch(/^epubcfi\(/);
      const restored = bridge.parseCfi!(cfi)!;
      expect(restored.sectionIndex).toBe(2);
      expect(charOffsetFromRange(restored.toRange(doc)!)).toBe(offset);
      expect(parseLocator(JSON.parse(JSON.stringify({ ...position(offset), cfi })))).toEqual({
        ...position(offset),
        cfi,
      });
    }
  });
  it('rejects malformed positions and out-of-book CFIs', () => {
    expect(parseLocator({ ...position(), charOffset: -1 })).toBeUndefined();
    expect(parseLocator({ ...position(), progress: NaN })).toBeUndefined();
    expect(createLocatorBridge(1).parseCfi!('epubcfi(/6/8!/4/2:0)')).toBeNull();
  });
  it('debounces saves and restores the serialized position', async () => {
    vi.useFakeTimers();
    let saved: unknown = null;
    const set = vi.fn(async (_: string, p: Locator) => {
      saved = structuredClone(p);
    });
    const store = new PositionPersistence('pos:test', { get: async () => saved, set });
    store.schedule(position(1));
    store.schedule(position(2));
    await vi.advanceTimersByTimeAsync(999);
    expect(set).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(set).toHaveBeenCalledOnce();
    expect(await store.restore()).toEqual(position(2));
  });
  it('serializes concurrent writes and keeps only the newest pending position', async () => {
    let release!: () => void;
    const set = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      )
      .mockResolvedValue(undefined);
    const store = new PositionPersistence('pos:test', { get: async () => null, set });
    const first = store.flush(position(1));
    store.schedule(position(2));
    store.schedule(position(3));
    const last = store.flush();
    expect(set).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([first, last]);
    expect(set).toHaveBeenCalledTimes(2);
    expect(set.mock.calls[1]?.[1]).toEqual(position(3));
  });
  it('a place that was read to is written before one the reader is taken to, also after a failure', async () => {
    const set = vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined);
    const open = () => new PositionPersistence('pos:read', { get: async () => null, set });
    const written = () => set.mock.calls.splice(0).map(([, at, read]) => [at.charOffset, read]);
    const store = open();
    store.schedule(position(1), true);
    store.schedule(position(2), true);
    store.schedule(position(3));
    store.schedule(position(4));
    await expect(store.flush()).rejects.toThrow('disk');
    expect(written()).toEqual([[2, true]]);
    // The book is opened again: at the latest place, and nothing is lost.
    const again = open();
    expect(await again.restore()).toEqual(position(4));
    await again.flush();
    expect(written()).toEqual([[2, true], [4, false]]);
    // The same place once more, as leaving saves it, is no other step; asked for more there, it was read.
    again.schedule(position(5), true);
    await again.flush(position(5));
    again.schedule(position(6));
    again.schedule(position(6), true);
    await again.flush();
    expect(written()).toEqual([[5, true], [6, true]]);
    await again.flush();
    expect(written()).toEqual([]);
  });
  it('flushes immediately for close and retries failed writes', async () => {
    const set = vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined);
    const store = new PositionPersistence('pos:test', { get: async () => null, set });
    await expect(store.flush(position(9))).rejects.toThrow('disk');
    await store.flush();
    expect(set.mock.calls[1]?.[1]).toEqual(position(9));
  });
  it('a book opened again before its place is written opens at that place, and writes it', async () => {
    let release!: () => void;
    const set = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('disk'))
      .mockResolvedValue(undefined);
    const get = vi.fn(async () => position(1));
    const open = (key = 'pos:slow') => new PositionPersistence(key, { get, set });
    const slow = open().flush(position(5));
    const reopened = open();
    expect(await reopened.restore()).toEqual(position(5));
    expect(await open('pos:other').restore()).toEqual(position(1));
    release();
    await slow;
    await reopened.flush();
    expect(await open().restore()).toEqual(position(1)); // on disk now, so the store is asked again
    await expect(open().flush(position(7))).rejects.toThrow('disk');
    const again = open();
    expect(await again.restore()).toEqual(position(7));
    await again.flush();
    expect(set.mock.calls.at(-1)).toEqual(['pos:slow', position(7), false]);
  });
});

it('provides EPUB global UTF-16 offsets from cached section characters', () => {
  const bridge = createLocatorBridge(3, () => [10, 4, 8]);
  expect(bridge.globalCharOffset?.(2, 3)).toBe(17);
  expect(bridge.globalCharOffset?.(1, 99)).toBe(14);
  expect(createLocatorBridge(3).globalCharOffset?.(1, 0)).toBeNull();
});
