// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BookSource } from '../book/BookSource';
import { compileStyle } from '../style/compileStyle';
import { DEFAULT_READING_STYLE } from '../style/readingStyle';
import { FlowRenderer } from './FlowRenderer';

const state = vi.hoisted(() => ({
  mounted: new Set([0, 1]),
  reduced: false,
  doc: null as Document | null,
  /** Sections whose height is only an estimate, and the real height each gets once it is loaded. */
  estimated: new Map<number, number>(),
  hooks: null as unknown as { onLayoutChanged(): void },
  layout: null as unknown as { setContentHeight(i: number, px: number, measured: boolean): boolean },
}));
// Real navigation + animation + pixel writer, with deterministic mounted section geometry.
vi.mock('./flow/flowSlots', async () => {
  const { SlotLayout } = await import('./flow/slotLayout');
  return {
    FlowSlots: class {
      scroller = document.createElement('div');
      layout = new SlotLayout(3, { padTop: 0, padBottom: 0, separatorPx: 0 }, 2000);
      textAnchor = null;
      stats = {};
      constructor(host: HTMLElement, _book: unknown, _style: unknown, hooks: typeof state.hooks) {
        state.hooks = hooks;
        state.layout = this.layout;
        for (const i of [0, 1, 2]) this.layout.setContentHeight(i, state.estimated.has(i) ? 70 : 2000, !state.estimated.has(i));
        Object.defineProperties(this.scroller, {
          clientWidth: { value: 1000 },
          clientHeight: { value: 800 },
          scrollHeight: { value: 6000 },
        });
        host.append(this.scroller);
      }
      frameAt(index: number) {
        return state.mounted.has(index) ? { index, ready: true, doc: state.doc, text: () => null } : null;
      }
      ensureMounted(index: number) {
        state.mounted.add(index);
        const height = state.estimated.get(index);
        if (height) this.layout.setContentHeight(index, height, true);
        return Promise.resolve(this.frameAt(index));
      }
      reconcile() {}
      destroy() {
        this.scroller.remove();
      }
    },
  };
});
vi.mock('./flow/flowAnchor', async (original) => ({
  ...(await original<typeof import('./flow/flowAnchor')>()),
  captureAnchor: () => ({ index: 0, range: null }),
  textAnchorOf: () => null,
  // Same first character everywhere; progress follows the real N1 rule (1 only at the end).
  locatorOf: (_s: unknown, _a: unknown, _z: unknown, _b: unknown, atEnd: boolean) => ({
    sectionIndex: 0,
    charOffset: 0,
    progress: atEnd ? 1 : 0.99,
  }),
}));

let time: number;
let id: number;
let frames: Map<number, FrameRequestCallback>;
let renderer: FlowRenderer;
let barsStay: boolean;
beforeEach(async () => {
  time = id = 0;
  frames = new Map();
  state.reduced = false;
  state.doc = null;
  state.mounted = new Set([0, 1]);
  state.estimated.clear();
  vi.useFakeTimers();
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(++id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (n: number) => frames.delete(n));
  vi.stubGlobal('matchMedia', () => ({ matches: state.reduced }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  barsStay = false;
  renderer = new FlowRenderer({ barsStay: () => barsStay });
  const host = document.createElement('div');
  document.body.append(host);
  await renderer.mount(
    host,
    { sections: [{ size: 1 }, { size: 1 }, { size: 1 }], resolveHref: (href) => ({ index: +href }) } as BookSource,
    compileStyle(DEFAULT_READING_STYLE),
  );
});
afterEach(() => {
  renderer.destroy();
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function advance(ms: number) {
  const end = time + ms;
  while (time < end - 1e-7) {
    time = Math.min(end, time + 1000 / 240);
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((cb) => cb(time));
  }
}

it('pages by the overlap-preserving target, moves on the key press, and retargets another press without a write or stall', () => {
  renderer.page(1);
  expect(renderer.getScrollTop()).toBe(1); // first pixel on the keydown: the next painted frame shows motion
  advance(50);
  const at = renderer.getScrollTop();
  renderer.page(1);
  expect(renderer.getScrollTop()).toBe(at);
  advance(1000 / 240);
  expect(renderer.getScrollTop()).toBeGreaterThan(at);
  advance(200);
  expect(renderer.getScrollTop()).toBe(1460);
  renderer.scrollElement!.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(1000);
  advance(500);
  expect(renderer.getScrollTop()).toBe(1460);
});

it('one screen is what can be read between bars that stay, for every key and for the way back', () => {
  const step = (dir: 1 | -1) => {
    const from = renderer.getScrollTop();
    renderer.page(dir);
    advance(300);
    return renderer.getScrollTop() - from;
  };
  expect(step(1)).toBe(730);
  barsStay = true;
  expect(step(1)).toBe(730 - 40 - 48);
  expect(step(-1)).toBe(-(730 - 40 - 48));
  expect(step(-1)).toBe(-(730 - 40 - 48));
  expect(renderer.canPage(-1)).toBe(true);
  expect(step(-1)).toBe(-88);
  expect([renderer.canPage(-1), renderer.canPage(1)]).toEqual([false, true]);
});

it.each<[string, (signal: AbortSignal) => Promise<void>]>([
  ['a link', (signal) => renderer.goTo({ href: '2' }, signal)],
  ['the end of the book', (signal) => renderer.goTo({ sectionIndex: 2, cfi: null, charOffset: 0, globalCharOffset: null, progress: 1, snippet: '' }, signal)],
  ['the end of a chapter', (signal) => renderer.goToSectionEdge(1, 'end', signal)],
])('%s that is called off while it loads never takes the reader away from where they have scrolled to', async (_, go) => {
  const seen: string[] = [];
  state.mounted.clear();
  state.layout.setContentHeight(2, 70, false); // the end of the book has to be loaded first
  renderer.on('relocate', ({ reason }) => seen.push(reason));
  const loads = (signal: AbortSignal) => {
    state.mounted.clear();
    return go(signal);
  };
  const call = new AbortController();
  const off = loads(call.signal);
  renderer.scrollBy(600); // a held arrow, the wheel
  call.abort();
  await off;
  expect([renderer.getScrollTop(), seen]).toEqual([600, []]);
  await loads(new AbortController().signal);
  expect(renderer.getScrollTop()).toBeGreaterThan(600);
  expect(seen).toEqual(['goto']);
});

it('G-PM4: PgDn moves on every frame from the keydown to the end of its ease-out', () => {
  const tops = [renderer.getScrollTop()];
  renderer.page(1);
  tops.push(renderer.getScrollTop()); // the keydown lead
  for (let i = 0; i < 120; i++) {
    advance(1000 / 240);
    tops.push(renderer.getScrollTop());
  }
  const deltas = tops.slice(1).map((t, i) => t - tops[i]!);
  const last = deltas.map((d) => d !== 0).lastIndexOf(true);
  expect(deltas.slice(0, last + 1).filter((d) => d === 0)).toEqual([]);
  expect(renderer.getScrollTop()).toBe(730); // same destination
});

it('G-PM2: a locator with progress 1 restores to the end of the book and reads 100%', async () => {
  const restored = new FlowRenderer();
  const seen: number[] = [];
  restored.on('relocate', ({ locator }) => seen.push(locator.progress));
  const host = document.createElement('div');
  document.body.append(host);
  await restored.mount(
    host,
    { sections: [{ size: 1 }, { size: 1 }, { size: 1 }] } as BookSource,
    compileStyle(DEFAULT_READING_STYLE),
    { sectionIndex: 2, cfi: null, charOffset: 900, globalCharOffset: null, progress: 1, snippet: 'last line' },
  );
  expect(restored.getScrollTop()).toBe(5200); // the bottom, not "the saved line at the top"
  expect(restored.isAtEnd()).toBe(true);
  expect(seen).toEqual([1]);
  restored.destroy();
});

it('G-PM2: reaching the end emits progress 1 even when the first character on screen does not change', () => {
  const seen: number[] = [];
  renderer.on('relocate', ({ locator }) => seen.push(locator.progress));
  const settle = () => {
    renderer.scrollElement!.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(1000);
  };
  renderer.setScrollTop(5180); // restored a part line short of the bottom
  settle();
  renderer.setScrollTop(5200); // Ctrl+End: a 20 px move, same first character
  settle();
  // 5180 is the same position as the mount (same first character, not the end): no event. The end
  // is a new position; the old key (section:char) dropped it and the readout stayed at 99%.
  expect(seen).toEqual([1]);
});

it('N1: the bottom tolerates the fractional device-pixel scrollTop of a scaled display', () => {
  renderer.setScrollTop(5199.4);
  expect(renderer.isAtEnd()).toBe(true);
  renderer.setScrollTop(5198);
  expect(renderer.isAtEnd()).toBe(false);
});

it('the end of the book is not told from estimated heights, and is reported once they are real', () => {
  const seen: unknown[] = [];
  renderer.on('relocate', ({ locator, reason }) => seen.push(locator.progress, reason));
  const loaded = (height: number) => {
    state.layout.setContentHeight(2, height, true);
    state.hooks.onLayoutChanged();
    vi.advanceTimersByTime(1000);
  };
  state.layout.setContentHeight(2, 70, false); // a picture still to be loaded
  renderer.scrollElement!.scrollTop = 3400;
  renderer.scrollElement!.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(1000);
  expect(renderer.isAtEnd()).toBe(false);
  loaded(700);
  expect([renderer.isAtEnd(), seen]).toEqual([false, []]);
  loaded(200);
  // Not as scrolling: the reader has not moved.
  expect([renderer.isAtEnd(), seen]).toEqual([true, [1, 'resize']]);
});

it('settle reports what was scrolled at once and only once, and nothing at rest', () => {
  const seen: unknown[] = [];
  renderer.on('relocate', ({ locator, reason }) => seen.push(locator.progress, reason));
  renderer.settle();
  expect(seen).toEqual([]);
  time = 1;
  renderer.setScrollTop(5200);
  renderer.scrollElement!.dispatchEvent(new Event('scroll'));
  expect(seen).toEqual([]);
  renderer.settle();
  expect(seen).toEqual([1, 'scroll']);
  vi.advanceTimersByTime(1000);
  expect(seen).toHaveLength(2);
});

it('going to the end first loads what shares the last screen', async () => {
  state.estimated.set(1, 700).set(2, 200);
  state.mounted = new Set([0]);
  const r = new FlowRenderer();
  const host = document.createElement('div');
  document.body.append(host);
  await r.mount(host, { sections: [{ size: 1 }, { size: 1 }, { size: 1 }] } as BookSource, compileStyle(DEFAULT_READING_STYLE), {
    sectionIndex: 1, cfi: null, charOffset: 0, globalCharOffset: null, progress: 1, snippet: '',
  });
  expect(r.getScrollTop()).toBe(2000 + 700 + 200 - 800);
  expect(r.isAtEnd()).toBe(true);
  r.destroy();
});

it('animates a mounted section edge within two viewports', async () => {
  renderer.setScrollTop(800);
  await renderer.goToSectionEdge(0, 'end');
  expect(renderer.getScrollTop()).toBe(800);
  advance(100);
  expect(renderer.getScrollTop()).toBeGreaterThan(800);
  expect(renderer.getScrollTop()).toBeLessThan(1200);
  advance(100);
  expect(renderer.getScrollTop()).toBe(1200);
});

it('jumps distant edges and nearby unmounted edges immediately', async () => {
  await renderer.goToSectionEdge(2, 'end');
  expect(renderer.getScrollTop()).toBe(5200);
  expect(renderer.isAtEnd()).toBe(true); // Ctrl+End is the end of the book
  state.mounted.delete(1);
  renderer.setScrollTop(1800);
  await renderer.goToSectionEdge(1, 'start');
  expect(renderer.getScrollTop()).toBe(2000);
});

it('snaps page and nearby edges under reduced motion', async () => {
  state.reduced = true;
  renderer.page(1);
  expect(renderer.getScrollTop()).toBe(730);
  await renderer.goToSectionEdge(0, 'start');
  expect(renderer.getScrollTop()).toBe(0);
  expect(frames.size).toBe(0);
});

it.each(['wheel', 'pointerdown'])('cancels a page on %s without a later correction', (event) => {
  renderer.page(1);
  advance(50);
  const at = renderer.getScrollTop();
  renderer.scrollElement!.dispatchEvent(new Event(event));
  advance(1000);
  expect(renderer.getScrollTop()).toBe(at);
});

it('keeps external anchoring corrections instead of writing stale absolute animation positions', () => {
  renderer.setScrollTop(1000);
  renderer.page(1);
  advance(50);
  renderer.scrollElement!.scrollTop += 300;
  advance(150);
  expect(renderer.getScrollTop()).toBe(2030);
});

it('reports the position about once a second while auto-scroll never comes to rest', () => {
  const seen: number[] = [];
  renderer.on('relocate', ({ locator }) => seen.push(locator.progress));
  renderer.setScrollTop(5200); // the end: the one place this file's locator mock tells apart
  time = 1;
  for (let i = 0; i < 70; i++) {
    renderer.scrollElement!.dispatchEvent(new Event('scroll'));
    time += 16;
    vi.advanceTimersByTime(16);
  }
  expect(seen).toEqual([1]);
});

it('asking for a page past the end is reported; the page that reaches the end is not', () => {
  let asked = 0;
  renderer.on('pastEnd', () => asked++);
  renderer.setScrollTop(5000);
  renderer.page(1);
  advance(300);
  expect(renderer.isAtEnd()).toBe(true);
  expect(asked).toBe(0);
  renderer.page(1);
  expect(asked).toBe(1);
  renderer.page(-1);
  expect(asked).toBe(1);
});

it('pagesAway counts page steps from the top of the view, and Infinity where nothing is mounted', () => {
  const at = (sectionIndex: number) =>
    ({ sectionIndex, charOffset: 0, globalCharOffset: null, cfi: null, progress: 0, snippet: '' });
  state.doc = document.implementation.createHTMLDocument(); // no text: the section's start counts
  renderer.setScrollTop(540);
  expect(renderer.pagesAway(at(1))).toBe(2); // 1460 px, a page step is 730
  renderer.setScrollTop(2730);
  expect(renderer.pagesAway(at(1))).toBe(1);
  expect(renderer.pagesAway(at(2))).toBe(Infinity);
});
