// @vitest-environment jsdom
/** The slot track with fake section frames (jsdom has no layout): failures, selections, the tail. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BookSource } from '../../book/BookSource';
import { compileStyle } from '../../style/compileStyle';
import { DEFAULT_READING_STYLE } from '../../style/readingStyle';
import { FlowSlots } from './flowSlots';
import type { SectionFrame } from './sectionFrame';

const heights = vi.hoisted(() => [3000, 3000, 120]);
vi.mock('./sectionFrame', () => ({
  SectionFrame: class {
    ready = false;
    iframe = document.createElement('iframe');
    clear = vi.fn();
    doc = { getSelection: () => ({ removeAllRanges: this.clear }), getElementsByTagName: () => [] };
    constructor(readonly index: number) {}
    load = () => Promise.resolve();
    applyCss() {}
    setWidth() {}
    setHeight() {}
    show() {
      this.ready = true;
    }
    measure = () => heights[this.index];
    destroy() {
      this.iframe.remove();
    }
  },
}));

const load = vi.fn<(i: number) => Promise<string>>();
const onRetry = vi.fn();
let slots: FlowSlots;
beforeEach(() => {
  load.mockReset().mockResolvedValue('blob:x');
  onRetry.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 800 });
  const book = { format: 'epub', sections: heights.map((_, i) => ({ size: 100, load: () => load(i), unload: vi.fn() })) };
  slots = new FlowSlots(document.body, book as unknown as BookSource, compileStyle(DEFAULT_READING_STYLE), {
    frame: { onKey: vi.fn(), onWheel: vi.fn() },
    onSectionReady: vi.fn(), onLayoutChanged: vi.fn(), onRetry, nativeAnchoring: false,
  });
});
afterEach(() => {
  slots.destroy();
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  vi.restoreAllMocks();
});

it('says so where a chapter could not be loaded, and loads it when asked again', async () => {
  load.mockRejectedValueOnce(new Error('missing'));
  expect(await slots.ensureMounted(1)).toBeNull();
  expect(slots.hasFailed(1)).toBe(true);
  const slot = slots.track.children[1]!;
  expect(slot.textContent).toContain('This chapter could not be displayed');
  slot.querySelector('button')!.click();
  expect(onRetry).toHaveBeenCalledWith(1);
  expect(await slots.ensureMounted(1)).not.toBeNull();
  expect(slots.hasFailed(1)).toBe(false);
  expect(slot.textContent).not.toContain('could not be displayed');
});

it('leaves room for the bars at both ends of the book, whatever the margin, and only there', () => {
  const withMargin = (marginY: number) => {
    slots.applyStyle(compileStyle({ ...DEFAULT_READING_STYLE, layout: { ...DEFAULT_READING_STYLE.layout, marginY } }));
    const { padTop, padBottom, separatorPx } = slots.layout.geometry;
    expect(slots.track.style.paddingTop).toBe(`${padTop}px`);
    return [padTop, padBottom, separatorPx];
  };
  const [, , separator] = withMargin(40);
  expect(withMargin(0)).toEqual([40, 48, separator]);
  expect(withMargin(80).slice(0, 2)).toEqual([80, 80]);
});

it('does not hammer a failed chapter while it is in view, but tries again after it was scrolled away', async () => {
  load.mockRejectedValueOnce(new Error('timeout'));
  await slots.ensureMounted(1);
  slots.reconcile({ first: 0, last: 1 }, new Set(), 5);
  expect(load.mock.calls.filter(([i]) => i === 1)).toHaveLength(1);
  slots.reconcile({ first: 2, last: 2 }, new Set(), 5);
  slots.reconcile({ first: 0, last: 1 }, new Set(), 5);
  expect(load.mock.calls.filter(([i]) => i === 1)).toHaveLength(2);
});

it('a new selection drops the ones in other chapters', async () => {
  const frames = (await Promise.all([slots.ensureMounted(0), slots.ensureMounted(1)])) as unknown as Array<SectionFrame & { clear: () => void }>;
  slots.clearSelections(frames[1]);
  expect(frames[0]!.clear).toHaveBeenCalledOnce();
  expect(frames[1]!.clear).not.toHaveBeenCalled();
  slots.clearSelections(); // a press in the margin
  expect(frames[1]!.clear).toHaveBeenCalledOnce();
});

it('lets a short last chapter start at the top once it is measured', async () => {
  await slots.ensureMounted(2);
  const { layout } = slots;
  expect(layout.startY(2, 40)).toBeLessThanOrEqual(layout.totalHeight - 800);
  expect(layout.textEnd).toBeLessThan(layout.totalHeight);
});
it('says nothing of a chapter that was still loading when the book was closed', async () => {
  let fail!: (e: Error) => void;
  load.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
  const mounted = slots.ensureMounted(1);
  slots.destroy();
  fail(new Error('the source is gone'));
  expect(await mounted).toBeNull();
  expect(console.warn).not.toHaveBeenCalled();
});
