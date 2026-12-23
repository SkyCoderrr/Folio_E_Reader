// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { TocItem } from '../../engine/book/BookSource';
import { TocSidebar, type TocSidebarProps } from './TocSidebar';
import { buildTocSpans, classifyToc, type TocBookInfo, type TocPosition } from './tocModel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toc: TocItem[] = [
  { label: 'A', href: 'a', subitems: [{ label: 'A1', href: 'a1', subitems: [{ label: 'A1x', href: 'a1x' }] }] },
  { label: 'B', href: 'b' },
];

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const hrefs = (items: TocItem[]): string[] => items.flatMap((i) => [i.href, ...hrefs(i.subitems ?? [])]);
/** Test inputs: a TocBookInfo + position (or just the current href), turned into spans + reading. */
type Over = Partial<TocSidebarProps> & { tocBook?: TocBookInfo; position?: TocPosition; currentHref?: string | null };
function render({ tocBook, position, currentHref = 'b', ...over }: Over = {}) {
  const t = over.toc ?? toc;
  const all = hrefs(t);
  const book: TocBookInfo = tocBook ?? {
    resolve: (h) => (all.includes(h) ? all.indexOf(h) : null),
    weights: all.map(() => 100),
    chapterKey: (s, h) => `${s}${h}`,
  };
  const spans = buildTocSpans(t, book);
  const at = position ?? (currentHref ? { sectionIndex: all.indexOf(currentHref), progress: 0 } : null);
  const props: TocSidebarProps = {
    open: true,
    animate: false,
    tab: 'contents',
    onTabChange: vi.fn(),
    toc: t,
    spans,
    reading: classifyToc(spans, at),
    onNavigate: vi.fn(),
    bookmarks: [{ id: '1', label: 'Ch 1', excerpt: 'text', progress: 0.5, createdAt: new Date().toISOString() }],
    onBookmarkOpen: vi.fn(),
    onBookmarkDelete: vi.fn(),
    ...over,
  };
  act(() => root.render(createElement(TocSidebar, props)));
  return props;
}

const labels = () => [...host.querySelectorAll('[role="treeitem"]')].map((e) => e.textContent);

it('renders a tree with the current row marked and deeper levels collapsed', () => {
  render();
  expect(host.querySelector('[role="tree"]')).not.toBeNull();
  expect(host.querySelector('[aria-current="true"]')?.textContent).toBe('B0%');
  expect(labels()).toEqual(['A', 'A1', 'B0%']);
});

it('Enter navigates the focused row', () => {
  const p = render();
  const row = host.querySelector<HTMLElement>('[aria-current="true"]')!;
  act(() => {
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(p.onNavigate).toHaveBeenCalledWith('b');
});

it('ArrowRight expands a collapsed row', () => {
  render({ currentHref: null });
  const a1 = [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((e) => e.textContent === 'A1')!;
  act(() => a1.focus());
  act(() => {
    a1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(labels()).toContain('A1x');
});

it('bookmark delete button calls onBookmarkDelete', () => {
  const p = render({ tab: 'bookmarks' });
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label^="Remove bookmark"]')!.click());
  expect(p.onBookmarkDelete).toHaveBeenCalledWith('1');
});

// ── t29u: visit memory styling ──
const book5 = (format: 'epub' | 'txt'): { toc: TocItem[]; tocBook: TocBookInfo } => ({
  toc: [0, 1, 2, 3, 4].map((i) => ({ label: `C${i}`, href: `s${i}` })),
  tocBook: {
    resolve: (h) => Number(h.slice(1)),
    weights: Array(5).fill(100),
    chapterKey: (s) => (format === 'txt' ? `t:${s}` : `s:${s}#`),
  },
});
const rowState = () =>
  [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].map((e) =>
    e.dataset.current === 'true' ? 'current' : e.dataset.read === 'true' ? 'read' : 'unread',
  );

it.each(['epub', 'txt'] as const)(
  '%s: last-read chapter accent + one %; other visited muted; skipped unread',
  (fmt) => {
    const { toc: t, tocBook } = book5(fmt);
    const key = (i: number) => (fmt === 'txt' ? `t:${i}` : `s:${i}#`);
    render({
      toc: t,
      tocBook,
      currentHref: null,
      position: { sectionIndex: 3, progress: 0.7 },
      readKeys: new Set([key(0), key(3), key(4)]), // 1 and 2 were skipped
    });
    expect(rowState()).toEqual(['read', 'unread', 'unread', 'current', 'read']);
    const pcts = host.querySelectorAll('[title="Progress in this chapter"]');
    expect(pcts).toHaveLength(1);
    expect(host.querySelector('[aria-current="true"]')?.contains(pcts[0])).toBe(true);
  },
);

it('the current chapter keeps the current treatment even when it was read before', () => {
  const { toc: t, tocBook } = book5('epub');
  render({ toc: t, tocBook, currentHref: null, position: { sectionIndex: 1, progress: 0.3 }, readKeys: new Set(['s:1#']) });
  expect(rowState()[1]).toBe('current');
});

it('no memory yet: nothing muted, exactly one %', () => {
  const { toc: t, tocBook } = book5('epub');
  render({ toc: t, tocBook, currentHref: null, position: { sectionIndex: 2, progress: 0.5 } });
  expect(rowState()).toEqual(['unread', 'unread', 'current', 'unread', 'unread']);
  expect(host.querySelectorAll('[title="Progress in this chapter"]')).toHaveLength(1);
});

// ── t32u: several chapters in one spine section (differ only by #fragment) ──
it('fragments: the measured entry is current; while measuring no row is current (no section-level guess)', () => {
  const t: TocItem[] = [
    { label: 'Title', href: 's0' },
    { label: 'I', href: 's1#c1' },
    { label: 'II', href: 's1#c2' },
    { label: 'V', href: 's1#c5' },
    { label: 'VI', href: 's2' },
  ];
  const base: TocBookInfo = {
    resolve: (h) => Number(h.slice(1, 2)),
    weights: [50, 900, 100],
    chapterKey: (s, h) => `s:${s}#${h.split('#')[1] ?? ''}`,
  };
  const position = { sectionIndex: 1, charOffset: 700, progress: 750 / 1050 }; // V spans 600..900
  const readKeys = new Set(['s:1#c1']); // I read, II skipped
  // the reader's section-level href (first entry of section 1) must not be used as a fallback
  render({ toc: t, tocBook: { ...base, pending: true }, currentHref: 's1#c1', position, readKeys });
  expect(rowState()).toEqual(['unread', 'read', 'unread', 'unread', 'unread']);
  expect(host.querySelectorAll('[title="Progress in this chapter"]')).toHaveLength(0);
  const offsets = new Map([['s1#c1', 0], ['s1#c2', 300], ['s1#c5', 600]]);
  render({ toc: t, tocBook: { ...base, offsets }, currentHref: 's1#c1', position, readKeys });
  expect(rowState()).toEqual(['unread', 'read', 'unread', 'current', 'unread']);
  expect(host.querySelector('[aria-current="true"] [title="Progress in this chapter"]')?.textContent).toBe('33%');
});

// ── long contents lists ──
const book3000 = (): { toc: TocItem[]; tocBook: TocBookInfo } => ({
  toc: Array.from({ length: 3000 }, (_, i) => ({ label: `C${i}`, href: `s${i}` })),
  tocBook: { resolve: (h) => Number(h.slice(1)), weights: Array(3000).fill(100), chapterKey: (s) => `s:${s}#` },
});
const press = (key: string) =>
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));

it('a list of 3,000 chapters draws only the rows near the view, and always the current one', () => {
  const into = vi.fn();
  Element.prototype.scrollIntoView = into;
  try {
    const { toc: t, tocBook } = book3000();
    render({ toc: t, tocBook, currentHref: null, position: { sectionIndex: 2000, progress: 0.667 } });
    const rows = [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    expect(rows.length).toBeLessThan(100);
    const current = host.querySelector<HTMLElement>('[aria-current="true"]')!;
    expect(current.textContent).toMatch(/^C2000/);
    expect(current.style.top).toBe(`${2000 * 33}px`);
    expect(host.querySelector<HTMLElement>('[role="tree"]')!.style.height).toBe(`${3000 * 33}px`);
    // Centred, and a screen reader hears where it is in the whole list.
    expect(into.mock.contexts).toContain(current);
    expect([current.getAttribute('aria-posinset'), current.getAttribute('aria-setsize')]).toEqual(['2001', '3000']);
  } finally {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  }
});

it('the keys reach every row of a long list, and scrolling away does not lose the focus', () => {
  const { toc: t, tocBook } = book3000();
  const p = render({ toc: t, tocBook, currentHref: null, position: { sectionIndex: 0, progress: 0 } });
  act(() => host.querySelector<HTMLElement>('[aria-current="true"]')!.focus());
  press('End');
  expect(document.activeElement?.textContent).toBe('C2999');
  press('ArrowUp');
  expect(document.activeElement?.textContent).toBe('C2998');
  // The view is still at the top here (no layout): the focused row is far outside of it.
  act(() => void host.querySelector('[role="tabpanel"]')!.dispatchEvent(new Event('scroll')));
  expect(document.activeElement?.textContent).toBe('C2998');
  press('Enter');
  expect(p.onNavigate).toHaveBeenCalledWith('s2998');
  press('Home');
  expect(document.activeElement?.textContent).toMatch(/^C0/);
});

it('says how many siblings a row has, level by level', () => {
  render({ currentHref: null });
  expect([...host.querySelectorAll('[role="treeitem"]')].map((e) => [e.getAttribute('aria-posinset'), e.getAttribute('aria-setsize')]))
    .toEqual([['1', '2'], ['1', '1'], ['2', '2']]);
});

it('the arrows go along the tabs, Search included where there is one', () => {
  const tabs = () => [...host.querySelectorAll('[role="tab"]')].map((e) => e.textContent);
  render();
  expect(tabs()).toEqual(['Contents', 'Bookmarks']);
  const p = render({ tab: 'search', search: createElement('p', null, 'results') });
  expect(tabs()).toEqual(['Contents', 'Bookmarks', 'Search']);
  expect(host.querySelector('[role="tabpanel"]')?.textContent).toBe('results');
  act(() => document.getElementById('toc-tab-search')!.focus());
  press('ArrowRight');
  expect(p.onTabChange).toHaveBeenLastCalledWith('contents', true);
  press('ArrowLeft');
  expect(p.onTabChange).toHaveBeenLastCalledWith('bookmarks', true);
});

it('reveals the chapter the reader is in also where its part leads to the same place', () => {
  const part = (label: string, href: string): TocItem => ({ label, href, subitems: [
    { label: `${label} book`, href, subitems: [{ label: `${label} chapter`, href }] },
  ] });
  render({ toc: [part('A', 'a'), part('B', 'b')], currentHref: 'b', tocBook: {
    resolve: (h) => (h === 'a' ? 0 : 1), weights: [100, 100], chapterKey: (s) => `${s}`,
  }, position: { sectionIndex: 1, progress: 0.5 } });
  expect(labels().some((l) => l?.startsWith('B chapter'))).toBe(true);
  expect(labels().some((l) => l?.startsWith('A chapter'))).toBe(false);
});

it('an entry that leads nowhere says so and moves nothing; over other entries it opens and closes them', () => {
  const p = render({
    toc: [
      { label: 'One', href: 'a' },
      { label: 'To come', href: '' },
      { label: '', href: 'gone', subitems: [{ label: 'Two', href: 'b' }] },
    ],
    currentHref: 'a',
    tocBook: { resolve: (h) => ({ a: 0, b: 1 })[h] ?? null, weights: [100, 100], chapterKey: (s) => `${s}` },
    position: { sectionIndex: 0, progress: 0 },
  });
  const row = (label: string) => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((e) => e.textContent!.startsWith(label))!;
  expect(row('To come').getAttribute('aria-disabled')).toBe('true');
  act(() => row('To come').click());
  act(() => void row('To come').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(row('Untitled').hasAttribute('aria-disabled')).toBe(false);
  act(() => row('Untitled').click());
  expect(row('Two')).toBeUndefined();
  act(() => row('Untitled').click());
  expect(p.onNavigate).not.toHaveBeenCalled();
  act(() => row('Two').click());
  expect(p.onNavigate).toHaveBeenCalledExactlyOnceWith('b');
});

it('goes into the notes with the keyboard: to the current one, else the first', () => {
  const list = (current: boolean) =>
    createElement('div', {}, [
      createElement('button', { key: 0, tabIndex: 0 }, 'Export'),
      createElement('ul', { key: 1 }, [
        createElement('li', { key: 1 }, createElement('button', { 'data-note-row': '' }, 'One')),
        createElement('li', { key: 2 }, createElement('button', { 'data-note-row': '', 'aria-current': current || undefined }, 'Two')),
      ]),
    ]);
  render({ tab: 'notes', notes: list(false), focusStamp: 1 });
  expect(document.activeElement!.textContent).toBe('One');
  render({ tab: 'notes', notes: list(true), focusStamp: 2 });
  expect(document.activeElement!.textContent).toBe('Two');
});

/** What the list was asked to scroll to, in order. */
function watchScrolling(run: (blocks: () => unknown[]) => void) {
  const into = vi.fn();
  Element.prototype.scrollIntoView = into;
  try {
    run(() => into.mock.calls.splice(0).map(([to]) => (to as ScrollIntoViewOptions).block));
  } finally {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  }
}

it('centres the current chapter when it opens, and after that only fetches one that is out of sight', () =>
  watchScrolling((blocks) => {
    render({ currentHref: 'a' });
    expect(blocks()[0]).toBe('center');
    render({ currentHref: 'b' });
    expect(blocks()).toEqual(['nearest']);
    render({ currentHref: 'a', open: false });
    render({ currentHref: 'a' });
    expect(blocks()[0]).toBe('center');
  }));

it('opened before the first chapter, the list does not jump when the reader chooses one', () =>
  watchScrolling((blocks) => {
    const at = { sectionIndex: -1, progress: 0 };
    render({ position: at });
    render({ currentHref: 'b' });
    expect(blocks()).toEqual(['nearest']);
    // Not known yet is another matter: the list is still to be opened at the chapter.
    render({ open: false });
    const reading = { currentKey: null, currentHref: null, currentChapterKey: null, percent: null, unsure: true };
    render({ reading });
    render({ currentHref: 'b' });
    expect(blocks()[0]).toBe('center');
  }));

it('a part that is folded up stands for the chapter in it, and stays folded', () => {
  const row = (label: string) => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((e) => e.textContent!.startsWith(label))!;
  render({ currentHref: 'a1x' });
  expect(row('A1x').getAttribute('aria-current')).toBe('true');
  act(() => row('A1').querySelector<HTMLElement>('span')!.click());
  expect(host.querySelector('[aria-current="true"]')).toBe(row('A1'));
  expect(row('A1').tabIndex).toBe(0);
  act(() => row('A').querySelector<HTMLElement>('span')!.click());
  expect(host.querySelector('[aria-current="true"]')).toBe(row('A'));
  render({ currentHref: 'a1' });
  expect(labels()).toEqual(['A', 'B']);
});

const marks = [1, 2, 3].map((n) => ({ id: `${n}`, label: `Ch ${n}`, excerpt: 'text', progress: n / 10, createdAt: new Date().toISOString() }));
it('the arrows, Home and End go through the bookmarks and are used up there; with Alt they are not', () => {
  render({ tab: 'bookmarks', bookmarks: marks });
  const at = () => document.activeElement!.textContent!.slice(0, 4);
  const send = (key: string, extra = {}) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
    act(() => void document.activeElement!.dispatchEvent(e));
    return e.defaultPrevented;
  };
  act(() => host.querySelector<HTMLElement>('li button')!.focus());
  for (const [key, to] of [['ArrowDown', 'Ch 2'], ['End', 'Ch 3'], ['ArrowDown', 'Ch 3'], ['ArrowUp', 'Ch 2'], ['Home', 'Ch 1'], ['ArrowUp', 'Ch 1']] as const) {
    expect(send(key)).toBe(true);
    expect(at()).toBe(to);
  }
  expect(send('ArrowDown', { altKey: true })).toBe(false);
  expect(at()).toBe('Ch 1');
});

it('the bookmarks are where they were left, after another tab and after the panel was closed', () => {
  const list = () => host.querySelector<HTMLElement>('ul[aria-label="Bookmarks"]')!;
  render({ tab: 'bookmarks', bookmarks: marks });
  list().scrollTop = 120;
  render({ tab: 'contents' });
  render({ tab: 'bookmarks', bookmarks: marks });
  expect(list().scrollTop).toBe(120);
  render({ tab: 'bookmarks', bookmarks: marks, open: false });
  render({ tab: 'bookmarks', bookmarks: marks });
  expect(list().scrollTop).toBe(120);
});
