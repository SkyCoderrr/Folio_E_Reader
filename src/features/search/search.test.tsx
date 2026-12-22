// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookSource } from '../../engine/book/BookSource';
import type { SearchHit } from '../../engine/search';
import {
  SearchController,
  type SearchControllerOptions,
  type SearchState,
} from './searchController';
import { SearchPanel } from './SearchPanel';
import { statusText } from './searchStatus';

const bookOf = (...bodies: string[]): BookSource => ({
  format: 'epub',
  metadata: { title: 'T' },
  toc: bodies.map((_, i) => ({ label: `Chapter ${i + 1}`, href: `s${i}` })),
  sections: bodies.map((b, i) => ({
    id: `s${i}`,
    linear: true,
    size: b.length,
    load: async () => '',
    unload: () => undefined,
    createDocument: async () => new DOMParser().parseFromString(`<body>${b}</body>`, 'text/html'),
  })),
  resolveHref: (h) => ({ index: Number(h.slice(1)), anchor: () => null }),
  splitTOCHref: (h) => [h],
  destroy: () => undefined,
});
const THREE = ['<p>fox one</p>', '<p>fox two, fox three</p>', '<p>fox four</p>'];

function setup(options: Partial<SearchControllerOptions> = {}, bodies = THREE) {
  const opened: string[] = [];
  const c = new SearchController(bookOf(...bodies), { open: (h) => opened.push(h.id), ...options });
  const done = () => vi.waitFor(() => expect(c.getState().status).toBe('done'));
  return { c, opened, done };
}

describe('SearchController', () => {
  it('groups by chapter and counts', async () => {
    const { c, done } = setup();
    c.setQuery('fox');
    expect(c.getState().status).toBe('searching');
    await done();
    expect(c.getState().groups.map((g) => [g.chapter, g.hits.length])).toEqual([
      ['Chapter 1', 1],
      ['Chapter 2', 2],
      ['Chapter 3', 1],
    ]);
    expect(c.getState()).toMatchObject({ count: 4, activeIndex: -1, limited: false, failed: 0 });
  });

  it('Enter before the search has run goes to the next match from the reading position, then on and round', async () => {
    const { c, opened, done } = setup({ position: () => ({ sectionIndex: 1, charOffset: 3 }) });
    c.setQuery('fox');
    c.step(1); // still in the typing delay
    await done();
    expect(opened).toEqual(['1:9']);
    c.step(1);
    c.step(1);
    c.step(-1);
    expect(opened).toEqual(['1:9', '2:0', '0:0', '2:0']);
    expect(c.getState().activeIndex).toBe(3);
  });

  it('Shift+Enter first goes to the match before the reading position', async () => {
    const { c, opened, done } = setup({ position: () => ({ sectionIndex: 1, charOffset: 3 }) });
    c.setQuery('fox');
    await done();
    c.step(-1);
    expect(opened).toEqual(['1:0']);
  });

  it('typing on cancels the running search: no result of the old query arrives', async () => {
    const { c, done } = setup();
    c.setQuery('fox');
    c.step(1);
    c.setQuery('four');
    await done();
    expect(c.getState().groups.flatMap((g) => g.hits.map((h) => h.excerpt.match))).toEqual([
      'four',
    ]);
    expect(c.getState().active).toBeNull();
  });

  it('keeps the current match when only case or accents change, and clears with the query', async () => {
    const { c, done } = setup();
    c.setQuery('fox');
    c.step(1);
    await done();
    c.setQuery('FÔX ');
    expect(c.getState()).toMatchObject({ query: 'FÔX ', status: 'done', activeIndex: 0 });
    c.setQuery('f');
    expect(c.getState()).toMatchObject({ status: 'short', count: 0, active: null });
    c.setQuery('');
    expect(c.getState()).toMatchObject({ status: 'idle', groups: [] });
  });

  it('tells the painter what to mark in each mounted section', async () => {
    const { c, done } = setup();
    expect(c.paintFor(1)).toBeNull();
    c.setQuery('fox');
    c.step(1);
    await done();
    c.step(1);
    expect(c.paintFor(1)).toEqual({
      current: { charOffset: 0, length: 3 },
      others: [
        { charOffset: 0, length: 3 },
        { charOffset: 9, length: 3 },
      ],
    });
    expect(c.paintFor(0)).toEqual({ current: null, others: [{ charOffset: 0, length: 3 }] });
    expect(c.paintFor(7)).toBeNull();
  });
});

describe('SearchPanel', () => {
  let root: Root;
  let box: HTMLElement;
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    box = document.createElement('div');
    document.body.append(box);
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.innerHTML = '';
  });
  const state = async (query = 'fox'): Promise<SearchState> => {
    const { c, done } = setup();
    c.setQuery(query);
    await done();
    return c.getState();
  };
  const show = async (s: SearchState, extra = {}) => {
    const on = {
      onQueryChange: vi.fn(),
      onOpen: vi.fn<(h: SearchHit) => void>(),
      onStep: vi.fn(),
      onClose: vi.fn(),
      onRetry: vi.fn(),
    };
    await act(async () => root.render(<SearchPanel state={s} {...on} {...extra} />));
    return on;
  };
  const field = () => box.querySelector('input')!;
  const rows = () => [...box.querySelectorAll<HTMLElement>('[data-hit]')];
  const key = (k: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
    return act(async () => void document.activeElement!.dispatchEvent(e));
  };

  it('focuses the field on request, steps with Enter and F3, closes with Escape', async () => {
    const on = await show(await state(), { focusStamp: 1 });
    expect(document.activeElement).toBe(field());
    await key('Enter');
    await key('Enter', { shiftKey: true });
    await key('F3');
    expect(on.onStep.mock.calls.flat()).toEqual([1, -1, 1]);
    await key('Escape');
    expect(on.onClose).toHaveBeenCalledOnce();
  });

  it('leaves Enter to an input method that is composing', async () => {
    const on = await show(await state(), { focusStamp: 1 });
    await key('Enter', { isComposing: true });
    expect(on.onStep).not.toHaveBeenCalled();
  });

  it('moves between the field and the matches with the arrow keys', async () => {
    const s = await state();
    const on = await show(s, { focusStamp: 1 });
    await key('ArrowDown');
    expect(document.activeElement).toBe(rows()[0]);
    await key('End');
    expect(document.activeElement).toBe(rows()[3]);
    await key('ArrowUp');
    expect(document.activeElement).toBe(rows()[2]);
    await act(async () => (document.activeElement as HTMLElement).click());
    expect(on.onOpen).toHaveBeenCalledWith(s.groups[1]!.hits[1]);
    await key('Home');
    await key('ArrowUp');
    expect(document.activeElement).toBe(field());
  });

  it('marks the match in the excerpt and the current one in the list', async () => {
    const s = await state();
    await show({ ...s, activeIndex: 1, active: s.groups[1]!.hits[0]! });
    expect(rows()[1]!.textContent).toBe('fox two, fox three');
    expect(rows()[1]!.querySelector('mark')!.textContent).toBe('fox');
    expect(box.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
    expect(box.querySelector('[role=status]')!.textContent).toBe('2 of 4');
  });

  it('says when nothing was found, when the list is cut and when part of the book failed', async () => {
    await show(await state('zebra'));
    expect(box.textContent).toContain('No matches for “zebra”');
    const s = await state();
    const on = await show({ ...s, limited: true, failed: 2 });
    expect(box.textContent).toContain('first 4 matches');
    expect(box.textContent).toContain('2 sections of this book could not be searched');
    await act(async () =>
      [...box.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!.click(),
    );
    expect(on.onRetry).toHaveBeenCalledOnce();
  });

  it('renders a long list in pages, as far as the current match, with full counts', async () => {
    const { c, done } = setup({}, [`<p>${'fox '.repeat(300)}</p>`, THREE[0]!]);
    c.setQuery('fox');
    await done();
    const s = c.getState();
    await show(s, { focusStamp: 1 });
    expect(rows()).toHaveLength(120);
    expect(box.querySelector('h3')!.textContent).toBe('Chapter 1300');
    await key('ArrowDown');
    await key('End');
    expect(rows()).toHaveLength(240);
    await show({ ...s, activeIndex: 300, active: s.groups[1]!.hits[0]! });
    expect(rows()).toHaveLength(301);
    expect(box.querySelector('[aria-current="true"]')!.textContent).toBe('fox one');
  });

  it('status text', async () => {
    const s = await state();
    expect(statusText(s)).toBe('4 matches');
    expect(statusText({ ...s, count: 1 })).toBe('1 match');
    expect(statusText({ ...s, count: 1000, limited: true })).toBe('1,000+ matches');
    expect(statusText({ ...s, count: 0, status: 'searching' })).toBe('Searching…');
    expect(statusText({ ...s, count: 0, status: 'short' })).toBe('Type at least two letters');
  });
});
