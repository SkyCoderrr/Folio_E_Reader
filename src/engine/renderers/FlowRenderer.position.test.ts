// @vitest-environment jsdom
/** The reading position belongs to the reader: only scrolling and jumps change it. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Locator } from '@contract/types';
import type { BookSource } from '../book/BookSource';
import { compileStyle } from '../style/compileStyle';
import { DEFAULT_READING_STYLE } from '../style/readingStyle';
import { FlowRenderer } from './FlowRenderer';
import type { FrameHooks } from './flow/sectionFrame';

const LINES = 1000;
const state = vi.hoisted(() => ({ w: 1280, failed: -1, doc: null as Document | null, hooks: null as unknown }));
vi.mock('./flow/flowSlots', async () => {
  const { SlotLayout } = await import('./flow/slotLayout');
  const { buildSectionText } = await import('./flow/sectionText');
  return {
    FlowSlots: class {
      scroller = document.createElement('div');
      layout = new SlotLayout(3, { padTop: 40, padBottom: 40, separatorPx: 105, tailPx: 500 });
      textAnchor = null;
      constructor(host: HTMLElement, _b: unknown, _s: unknown, hooks: { frame: unknown }) {
        state.hooks = hooks.frame;
        Object.defineProperties(this.scroller, {
          clientWidth: { get: () => state.w },
          clientHeight: { get: () => 800 },
          scrollHeight: { get: () => this.layout.totalHeight },
        });
        host.append(this.scroller);
        this.applyStyle();
      }
      applyStyle() {
        [0, 1].forEach((i) => this.layout.setContentHeight(i, (LINES * 35 * 1280) / state.w, true));
        this.layout.setContentHeight(2, 100, true);
      }
      frameAt = (index: number) => (index === state.failed ? null : { index, ready: true, doc: state.doc, text: () => state.doc && buildSectionText(state.doc) });
      ensureMounted = (index: number) => Promise.resolve(this.frameAt(index));
      hasFailed = (index: number) => index === state.failed;
      reconcile() {}
      clearSelections() {}
      destroy() {}
    },
  };
});
// A new position is always taken from the start of the top line, so each one is a little earlier.
vi.mock('./flow/flowAnchor', async (original) => {
  const real = await original<typeof import('./flow/flowAnchor')>();
  return {
    ...real,
    captureAnchor: (...a: Parameters<typeof real.captureAnchor>) => {
      const anchor = real.captureAnchor(...a);
      return { ...anchor, fraction: Math.max(0, anchor.fraction - 0.5 / LINES) };
    },
  };
});

const frames: FrameRequestCallback[] = [];
const onExternalLink = vi.fn();
const book = { sections: [1, 1, 1].map((size, i) => ({ id: `s${i}`, size })), resolveHref: (h: string) => ({ index: +h, anchor: () => null }) } as unknown as BookSource;
let renderer: FlowRenderer;
const open = async (at?: Locator) => {
  renderer = new FlowRenderer({ onExternalLink });
  await renderer.mount(document.body, book, compileStyle(DEFAULT_READING_STYLE), at);
};
const width = (w: number) => {
  state.w = w;
  renderer.resize();
  frames.splice(0).forEach((f) => f(0));
  vi.advanceTimersByTime(500);
};
beforeEach(() => {
  Object.assign(state, { w: 1280, failed: -1, doc: null });
  frames.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => {
  renderer.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('does not creep back through the book with repeated resizes and style changes', async () => {
  await open();
  renderer.setScrollTop(12345);
  const before = renderer.getLocator().progress;
  const reported: number[] = [];
  renderer.on('relocate', (e) => reported.push(e.locator.progress));
  for (let i = 0; i < 8; i++) {
    width(700);
    width(1280);
    await renderer.setStyle(compileStyle(DEFAULT_READING_STYLE));
  }
  expect(new Set(reported)).toEqual(new Set([before]));
  renderer.scrollBy(3000); // the reader moves: a new position
  expect(renderer.getLocator().progress).toBeGreaterThan(before);
});

it('a short last chapter starts at the top; reading keys do not run on into the empty space', async () => {
  await open();
  await renderer.goTo({ href: '2' });
  const top = renderer.getScrollTop();
  expect(renderer.getSectionIndex()).toBe(2);
  expect(renderer.isAtEnd()).toBe(true);
  renderer.page(1);
  expect(renderer.getScrollTop()).toBe(top);
  await renderer.goToSectionEdge(2, 'end');
  const end = renderer.getScrollTop();
  expect(end).toBeLessThan(top); // the last line at the bottom of the view
  renderer.page(1);
  renderer.scrollBy(500);
  expect(renderer.getScrollTop()).toBe(end);
});

it('a jump to a chapter leaves room for the top bar', async () => {
  await open();
  await renderer.goTo({ href: '1' });
  expect(renderer.getScrollTop()).toBe(40 + 35000 + 105 - 40);
  expect(renderer.getSectionIndex()).toBe(1);
});

it('keeps the saved position of a chapter that cannot be displayed, and shows its notice', async () => {
  state.failed = 1;
  const saved: Locator = { sectionIndex: 1, cfi: null, charOffset: 777, globalCharOffset: null, progress: 0.5, snippet: 'saved' };
  await open(saved);
  expect(renderer.getSectionIndex()).toBe(1);
  expect(renderer.getLocator()).toEqual(saved);
});

it('comes back to a chapter that cannot be displayed by its section when nothing else is known', async () => {
  state.failed = 1;
  // The other chapters have text to land on.
  state.doc = new DOMParser().parseFromString('<p>text</p>', 'text/html');
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  // Progress of the measured book, where the chapter is empty; by file sizes it is in the last one.
  const saved: Locator = { sectionIndex: 1, cfi: null, charOffset: 0, globalCharOffset: null, progress: 0.9, snippet: '' };
  await open(saved);
  expect(renderer.getSectionIndex()).toBe(1);
  expect(renderer.getLocator()).toEqual(saved);
});

it('hands on the raw address of an external link and follows internal ones itself', async () => {
  await open();
  const { onLink } = state.hooks as FrameHooks;
  onLink({ index: 0 } as never, 'https://example.com/a?b=1#c');
  onLink({ index: 0 } as never, ' //example.com/x ');
  expect(onExternalLink.mock.calls).toEqual([['https://example.com/a?b=1#c'], ['//example.com/x']]);
});

it('the end of a chapter inside a file: its last line at the bottom; one that fits the view is shown from its start', async () => {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = '<p>before</p><h2 id="a">A</h2><p>text</p><h2 id="b">B</h2><p>more</p>';
  Object.assign(Range.prototype, { // jsdom has no layout
    getClientRects: () => [],
    getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0 }),
  });
  const top = (id: string, y: number) => {
    doc.getElementById(id)!.getBoundingClientRect = () => ({ top: y, height: 30, bottom: y + 30 }) as DOMRect;
  };
  top('a', 1000);
  top('b', 5000);
  state.doc = doc;
  vi.spyOn(book, 'resolveHref').mockImplementation((h) => ({ index: 1, anchor: (d) => d.getElementById(h) }));
  await open();
  await renderer.goTo({ href: 'b' });
  const next = renderer.getScrollTop();
  const lead = 40; // startInset: what a jump keeps above its target
  const a = { index: 1, href: 'a' };
  const b = { index: 1, href: 'b' };
  await renderer.goToChapterEnd(a, b);
  expect(renderer.getScrollTop()).toBe(next + lead - 800);
  top('a', 4500);
  await renderer.goToChapterEnd(a, b);
  const start = renderer.getScrollTop();
  expect(start).toBe(next - 500);
  expect(renderer.getLocator().charOffset).toBe('before'.length); // in this chapter, although the one before shows above it
  await renderer.goToChapterEnd(a, b);
  expect(renderer.getScrollTop()).toBe(start);
  // To the end of the file, above the footer, where the next chapter has a file of its own.
  await renderer.goToChapterEnd(b, { index: 2, href: null });
  expect(renderer.getScrollTop()).toBe(next + lead - 5000 + 35_000 + 104 - 800);
  // The end of the last chapter is the end of the book; a short one keeps its heading at the top.
  await renderer.goToSectionEdge(2, 'end');
  const bottom = renderer.getScrollTop();
  await renderer.goToChapterEnd({ index: 1, href: null }, null);
  expect(renderer.getScrollTop()).toBe(bottom);
  await renderer.goToSectionEdge(2, 'start');
  const heading = renderer.getScrollTop();
  expect(heading).toBeGreaterThan(bottom);
  await renderer.goToChapterEnd({ index: 2, href: null }, null);
  expect(renderer.getScrollTop()).toBe(heading);
  expect(renderer.getLocator().progress).toBe(1);
  vi.mocked(book.resolveHref).mockRestore();
  Reflect.deleteProperty(Range.prototype, 'getClientRects');
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
});
