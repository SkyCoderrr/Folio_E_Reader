// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BookSource } from '../../../engine/book/BookSource';
import type { SearchHit } from '../../../engine/search';
import type { BookSearch } from '../../search/searchController';
import { ReaderSearch } from './readerSearch';

const page = (body: string) => new DOMParser().parseFromString(`<body>${body}</body>`, 'text/html');
const bookOf = (...bodies: string[]) =>
  ({
    format: 'txt',
    metadata: { title: 'T' },
    toc: [],
    sections: bodies.map((b, i) => ({ id: `s${i}`, size: b.length, createDocument: async () => page(b) })),
    resolveHref: () => null,
    splitTOCHref: (h: string) => [h],
    destroy: () => undefined,
  }) as unknown as BookSource;

/** A mounted section. jsdom has no highlights, so the window gets the two parts that are used. */
function mount(index: number, body: string) {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const doc = frame.contentDocument!;
  doc.body.innerHTML = body;
  const highlights = new Map<string, { ranges: Range[] }>();
  const set = vi.spyOn(highlights, 'set');
  Object.assign(frame.contentWindow!, {
    CSS: { highlights },
    Highlight: class {
      ranges: Range[];
      priority = 0;
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    },
  });
  const marked = (name: string) => highlights.get(`folio-search-${name}`)?.ranges.map(String) ?? [];
  return { event: { index, doc }, frame, set, current: () => marked('current'), others: () => marked('other') };
}

let search: ReaderSearch;
let controller: BookSearch | null;
let color: string;
let ink: string;
let page0: { sectionIndex: number; charOffset: number } | null;
const opened = vi.fn<(hit: SearchHit) => void>();
beforeEach(() => {
  controller = null;
  color = ink = 'red';
  page0 = null;
  opened.mockClear();
  search = new ReaderSearch({
    open: opened,
    position: () => page0,
    sectionChars: () => null,
    colors: () => ({ current: color, others: color, underline: color, ink, othersInk: ink }),
    changed: (c) => (controller = c),
  });
  search.useSource(bookOf('<p>a fox and a fox</p>', '<p>one fox</p>'));
});
afterEach(() => {
  search.dispose();
  document.body.replaceChildren();
});
const done = () => vi.waitFor(() => expect(controller?.getState().status).toBe('done'));
const find = async (query: string) => {
  search.setQuery(query);
  await done();
};

it('makes no search until it is first shown', () => {
  expect(controller).toBeNull();
  search.show(true);
  expect(controller).not.toBeNull();
});

it('marks every match while shown, also in sections that load later, and clears them when closed', async () => {
  const first = mount(0, '<p>a fox and a fox</p>');
  search.loaded(first.event);
  search.show(true);
  await find('fox');
  expect(first.others()).toEqual(['fox', 'fox']);
  const later = mount(1, '<p>one fox</p>');
  search.loaded(later.event);
  expect(later.others()).toEqual(['fox']);
  controller!.step(1);
  expect(opened).toHaveBeenCalledOnce();
  expect(first.current()).toEqual(['fox']);
  expect(first.others()).toEqual(['fox']);
  search.show(false);
  expect([...first.current(), ...first.others(), ...later.others()]).toEqual([]);
  // The same search is there again.
  search.show(true);
  expect(controller!.getState()).toMatchObject({ query: 'fox', count: 3, activeIndex: 0 });
  expect(first.current()).toEqual(['fox']);
});

it('paints a remounted section again, and an unchanged one only once', async () => {
  const first = mount(0, '<p>a fox and a fox</p>');
  search.loaded(first.event);
  search.show(true);
  await find('fox');
  const times = first.set.mock.calls.length;
  search.paint();
  expect(first.set).toHaveBeenCalledTimes(times);
  color = 'blue';
  search.paint();
  expect(first.set.mock.calls.length).toBeGreaterThan(times);
  const before = first.set.mock.calls.length;
  ink = 'green'; // only the text of the theme has another colour
  search.paint();
  expect(first.set.mock.calls.length).toBeGreaterThan(before);
  expect(first.event.doc.querySelector('#er-search')!.textContent).toContain('color: green');
  first.frame.remove();
  const again = mount(0, '<p>a fox and a fox</p>');
  search.loaded(again.event);
  expect(again.others()).toEqual(['fox', 'fox']);
});

it('a picked match stays marked alone until Escape, or until it is read past', async () => {
  const first = mount(0, '<p>a fox and a fox</p>');
  search.loaded(first.event);
  search.show(true);
  await find('fox');
  const seen = () => true;
  expect(search.dismissMark(seen)).toBe(false); // the open panel is closed by Escape itself
  const pick = () => {
    search.show(true);
    controller!.open(controller!.getState().groups[0]!.hits[1]!);
    search.show(false);
    search.keepCurrent();
    expect(first.current()).toEqual(['fox']);
    expect(first.others()).toEqual([]);
  };
  pick();
  expect(search.dismissMark(seen)).toBe(true);
  expect(first.current()).toEqual([]);
  expect(search.dismissMark(seen)).toBe(false);
  pick();
  expect(search.dismissMark(() => false)).toBe(false); // nobody saw it: Escape is not used up
  expect(first.current()).toEqual([]);
  pick();
  search.moved('scroll', () => true);
  expect(first.current()).toEqual(['fox']);
  search.moved('scroll', () => false);
  expect(first.current()).toEqual([]);
});

it('leaves nothing marked when no match was opened', async () => {
  const first = mount(0, '<p>a fox and a fox</p>');
  search.loaded(first.event);
  search.show(true);
  await find('fox');
  search.keepCurrent();
  expect([...first.current(), ...first.others()]).toEqual([]);
  expect(search.dismissMark(() => true)).toBe(false);
});

it.each(['show', 'keepCurrent'] as const)('a step that waits for the scan is dropped when the search closes (%s)', async (how) => {
  search.show(true);
  search.setQuery('fox');
  controller!.step(-1); // before the first match: only the finished scan knows the last one
  if (how === 'show') search.show(false);
  else search.keepCurrent();
  await done();
  expect(opened).not.toHaveBeenCalled();
});

it('searches the same words in the new text when the book is split again', async () => {
  search.show(true);
  await find('fox');
  search.useSource(bookOf('<p>fox</p>'));
  await done();
  expect(controller!.getState()).toMatchObject({ query: 'fox', count: 1 });
});

it('changes between the whole book and what comes before a place, with the words kept', async () => {
  await find('fox');
  expect(controller!.getState()).toMatchObject({ count: 3 });
  expect(controller!.getState().earlier).toBeUndefined();
  search.searchEarlier('fox', { sectionIndex: 0, charOffset: 12 });
  await done();
  expect(controller!.getState()).toMatchObject({ query: 'fox', count: 1 });
  expect(controller!.getState().earlier).toBeDefined();
  search.setScope('book');
  await done();
  expect(controller!.getState()).toMatchObject({ query: 'fox', count: 3 });
});

it('before this page: made again when the tab opens or the reader goes elsewhere, not for a hidden one', async () => {
  const count = () => controller!.getState().count;
  const go = (charOffset: number) => {
    page0 = { sectionIndex: 1, charOffset };
    search.leave();
    search.moved('goto', () => false);
  };
  go(8);
  search.show(true);
  await find('fox');
  search.setScope('earlier');
  await done();
  expect(count()).toBe(3);
  go(0); // with the panel open
  await done();
  expect(count()).toBe(2);
  search.show(false);
  go(8);
  expect(controller!.getState()).toMatchObject({ status: 'done', count: 2 });
  search.show(true);
  await done();
  expect(count()).toBe(3);
});
it('steps from anywhere while the search is open or its match is marked, and not after that', async () => {
  search.loaded(mount(0, '<p>a fox and a fox</p>').event);
  expect(search.step(1)).toBe(false);
  search.show(true);
  expect(search.step(1)).toBe(false); // nothing is asked for
  await find('fox');
  expect(search.step(1)).toBe(true);
  search.show(false);
  search.keepCurrent();
  expect(search.step(1)).toBe(true);
  expect(controller!.getState().activeIndex).toBe(1);
  search.dismissMark(() => true);
  expect(search.step(1)).toBe(false);
  expect(controller!.getState().activeIndex).toBe(1);
});
