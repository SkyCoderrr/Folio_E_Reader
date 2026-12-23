// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locator } from '@contract/types';
import type { ScrollRenderer } from '../../../engine/renderers/createRenderer';
import type { GoToTarget, RelocateReason } from '../../../engine/renderers/Renderer';
import { Navigator, readsOn } from './navigator';

/** Places are given in characters; a page has 1000, the book 100 000. */
const at = (chars: number): Locator => ({
  sectionIndex: 0, cfi: null, charOffset: chars, globalCharOffset: chars, progress: chars / 100_000, snippet: 'text',
});

let kind: ScrollRenderer['kind'];
let loading: boolean;
let here: number;
/** The moves asked for, each under way until a test ends it. */
let moves: { target: unknown; signal: AbortSignal; done(): Promise<void>; fail(e: unknown): Promise<void> }[];
let mounted: boolean;
const hooks = {
  stopMotion: vi.fn(),
  leaveSearch: vi.fn(),
  historyChanged: vi.fn(),
  cueChanged: vi.fn(),
  failed: vi.fn(),
};
let nav: Navigator;
const move = (target: unknown, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const settle = (end: () => void) => async () => (end(), void (await new Promise((r) => setTimeout(r))));
    moves.push({ target, signal, done: settle(resolve), fail: (e) => settle(() => reject(e))() });
  });
const renderer = {
  get kind() {
    return kind;
  },
  get loading() {
    return loading;
  },
  sectionCount: 3,
  goTo: (target: GoToTarget, signal: AbortSignal) => move(target, signal),
  goToSectionEdge: (index: number, edge: string, signal: AbortSignal) => move([index, edge], signal),
  goToChapterEnd: (_start: unknown, _end: unknown, signal: AbortSignal) => move('chapter end', signal),
  getLocator: () => at(here),
  getLocatorRect: () => null,
  getViewportHeight: () => 800,
  getEffectivePagesPerView: () => 1,
  pagesAway: (to: Locator) => Math.abs(to.charOffset - here) / 1000,
  scrollBy: vi.fn(),
};
beforeEach(() => {
  kind = 'continuous';
  loading = false;
  mounted = true;
  here = 12_000;
  moves = [];
  vi.clearAllMocks();
  nav = new Navigator({
    ...hooks,
    host: document.createElement('div'),
    renderer: () => (mounted ? (renderer as unknown as ScrollRenderer) : null),
    spans: () => [],
  });
});
/** The renderer reports a place. */
const report = (chars: number, reason: RelocateReason = 'scroll') => {
  here = chars;
  return nav.relocated(at(chars), reason);
};
const jump = (chars: number) => {
  nav.to(at(chars));
  report(chars, 'goto');
};

describe('one navigation at a time', () => {
  it.each<[string, () => void]>([
    ['a chapter', () => nav.to({ href: 'two' })],
    ['an end of the book', () => nav.toEdge(2, 'end')],
    ['an end of the chapter', () => nav.toChapterEdge('end')],
    ['a passage', () => nav.toPassage(at(70_000))],
    ['a match', () => nav.toMatch(at(70_000))],
    ['a step back', () => nav.step('back')],
    ['what still has to be found', () => void nav.begin('match')],
  ])('%s calls off the one before', (_, go) => {
    jump(40_000);
    nav.to({ href: 'slow' });
    const { signal } = moves.at(-1)!;
    expect(signal.aborted).toBe(false);
    go();
    expect(signal.aborted).toBe(true);
  });

  it('a passage that can be read where it is calls it off as well, and goes nowhere', () => {
    nav.to({ href: 'slow' });
    vi.spyOn(renderer, 'getLocatorRect').mockReturnValueOnce({ top: 300, bottom: 320 } as never);
    kind = 'paged';
    nav.toPassage(at(12_100));
    expect(moves).toHaveLength(1);
    expect(moves[0]!.signal.aborted).toBe(true);
  });

  it('a match is not a reason to leave the search; every other place is', () => {
    nav.toMatch(at(50_000));
    expect(hooks.leaveSearch).not.toHaveBeenCalled();
    nav.to({ href: 'two' });
    nav.toPassage(at(60_000));
    expect(hooks.leaveSearch).toHaveBeenCalledTimes(2);
  });

  it('nothing happens before the text is there', () => {
    mounted = false;
    nav.to({ href: 'two' });
    nav.toPassage(at(1));
    nav.toChapterEdge('start');
    nav.step('back');
    expect(moves).toEqual([]);
  });

  it('when the pages go, what was loading in them is over; a place still looked for is not', () => {
    nav.to({ href: 'slow' });
    nav.unmounted();
    expect(moves[0]!.signal.aborted).toBe(true);
    const note = nav.begin('jump');
    nav.unmounted();
    expect(note.signal.aborted).toBe(false);
  });
});

describe('the reader goes on by themselves', () => {
  it('in scroll view that calls off a place that is loading: no way back, no message', async () => {
    nav.to({ href: 'slow' });
    nav.takeOver();
    expect(moves[0]!.signal.aborted).toBe(true);
    await moves[0]!.done();
    expect(report(13_000)).toBe(false);
    expect(nav.view).toEqual({ back: null, forward: null, offer: false });
    expect(hooks.failed).not.toHaveBeenCalled();
  });

  it('pages that are loading a place do not turn: the jump goes on and leads back', () => {
    kind = 'paged';
    nav.to({ href: 'slow' });
    loading = true;
    nav.takeOver();
    expect(moves[0]!.signal.aborted).toBe(false);
    report(60_000, 'goto');
    expect(nav.view).toEqual({ back: 0.12, forward: null, offer: true });
  });

  it('pages call off what still has to be found, and "Try again"', () => {
    kind = 'paged';
    const note = nav.begin('jump');
    nav.takeOver();
    expect(note.signal.aborted).toBe(true);
    nav.again(at(12_000));
    nav.takeOver();
    expect(moves[0]!.signal.aborted).toBe(true);
  });

  const view = document.createElement('div');
  Object.defineProperty(view, 'clientWidth', { value: 985 });
  const press = (init: Partial<PointerEvent>) => Object.assign(new Event('pointerdown'), { button: 0, ...init });
  const on = (target: Element, e: Event) => (target.dispatchEvent(e), e);
  it.each<[string, Event, boolean, boolean]>([
    ['the wheel', new WheelEvent('wheel'), true, true],
    ['Ctrl and the wheel, the text size', new WheelEvent('wheel', { ctrlKey: true }), false, false],
    ['a click', on(document.createElement('p'), press({ offsetX: 990 })), false, true],
    ['a tap', new Event('touchstart'), false, true],
    ['a finger that moves', new Event('touchmove'), true, true],
    ['words selected', new Event('selectionchange'), true, true],
    ['a press beside the text', on(view, press({ offsetX: 20 })), false, true],
    ['a press on the scroll bar', on(view, press({ offsetX: 990 })), true, true],
    ['the middle button', press({ button: 1 }), true, true],
  ])('%s', (_, e, scroll, pages) => {
    expect(readsOn(e, { kind: 'continuous', scrollElement: view } as unknown as ScrollRenderer)).toBe(scroll);
    expect(readsOn(e, { kind: 'paged' } as ScrollRenderer)).toBe(pages);
  });
});

describe('the arrival', () => {
  it('goes into the way back, also after a second jump before the first arrives', () => {
    nav.to({ href: 'slow' });
    report(12_200); // the rest of earlier scrolling
    nav.to(at(50_000));
    expect(report(50_000, 'goto')).toBe(true);
    expect(nav.view).toEqual({ back: 0.12, forward: null, offer: true });
    expect(hooks.historyChanged).toHaveBeenCalledExactlyOnceWith(nav.view);
  });

  it('two steps in a row go two places back, even before the first has arrived', () => {
    jump(40_000);
    report(43_000);
    jump(80_000);
    nav.step('back');
    nav.step('back');
    expect(moves.at(-1)!.target).toEqual(at(12_000));
    expect(nav.view.back).toBe(0.43); // nothing has moved yet
    report(12_000, 'goto');
    expect(nav.view).toMatchObject({ back: null, forward: 0.43 });
  });

  it('that never comes says so and changes nothing', async () => {
    jump(68_000);
    const before = nav.view;
    nav.step('back');
    await moves.at(-1)!.done();
    expect(hooks.failed).toHaveBeenCalledExactlyOnceWith();
    expect(nav.view).toEqual(before);
    nav.to({ href: 'two' });
    const error = new Error('gone');
    await moves.at(-1)!.fail(error);
    expect(hooks.failed).toHaveBeenLastCalledWith(error);
    report(71_000);
    jump(90_000);
    expect(nav.view.back).toBe(0.71);
  });

  it('of a glide is reported as scrolling, and is no jump once the reader takes over', async () => {
    nav.toEdge(0, 'end');
    expect(report(12_000)).toBe(false);
    await moves[0]!.done();
    expect(hooks.failed).not.toHaveBeenCalled();
    expect(report(14_000)).toBe(true);
    expect(nav.view).toMatchObject({ back: 0.12, offer: true });
    nav.toEdge(0, 'start');
    await moves[1]!.done();
    nav.takeOver();
    report(9000);
    expect(nav.view.back).toBe(0.12);
  });

  it('of "Try again" is no jump and no news for the search', () => {
    nav.again(at(12_000));
    expect(hooks.leaveSearch).not.toHaveBeenCalled();
    report(12_000, 'goto');
    expect(nav.view.offer).toBe(false);
  });

  it('keeps its way back when the book is measured meanwhile', () => {
    nav.to({ href: 'slow' });
    nav.rescale((l) => l.charOffset / 200_000);
    report(50_000, 'goto');
    expect(nav.view.back).toBe(0.06);
  });
});
