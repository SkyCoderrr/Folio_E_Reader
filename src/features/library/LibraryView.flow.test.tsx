// @vitest-environment jsdom
/** The library with its state: where the keyboard and the list are after each thing a user does. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, useLayoutEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { BookRecord, Keybindings } from '@contract/types';
import { sampleBooks } from '../../dev/sampleBooks';

vi.mock('../../ui/TitleBar', () => ({ TitleBar: () => null }));

import { LibraryView, type LibraryViewProps } from './LibraryView';
import { gridMetrics, ROW } from './gridMetrics';
import { useNavigationKeys } from '../../state/navigation';
import { overlays } from '../../state/overlayStore';
import { useSettings } from '../../state/settingsStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A layout jsdom does not have: an 800 px high scroller whose list starts 400 px down.
const LIST_AT = 400;
/** Height of the list's column headings, which the grid does not have. */
let headings = 0;
const WIDTH = 1200;
beforeEach(() => {
  headings = 0;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(WIDTH);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const start = LIST_AT + (document.querySelector('[aria-label="Sort by"]') ? headings : 0);
    const top = this.getAttribute('role') === 'listbox' ? start - scroller().scrollTop : 0;
    return DOMRect.fromRect({ y: top });
  });
});

const all = sampleBooks(1_000_000_000_000);
const many = Array.from({ length: 400 }, (_, i): BookRecord => ({
  ...all[2]!,
  id: `m${i}`,
  title: `Book ${String(i).padStart(3, '0')}${i % 2 ? ' odd' : ''}`,
  lastOpenedAt: null,
  finishedAt: null,
  readingAgain: false,
  progress: 0,
}));

let host: HTMLDivElement;
let root: Root;
/** What a parent does with the callbacks, as the store does. */
let set: (over: Partial<LibraryViewProps>) => void;
let now: LibraryViewProps;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  overlays.reset();
  vi.restoreAllMocks();
});
const quit = () => undefined;
function Live({ initial }: { initial: Partial<LibraryViewProps> & { books: BookRecord[] } }) {
  useNavigationKeys(quit);
  const [state, setState] = useState(initial);
  const change = (over: Partial<LibraryViewProps>) => setState((s) => ({ ...s, ...over }));
  const props: LibraryViewProps = {
    view: 'grid',
    sort: 'title',
    sortDir: 'asc',
    filter: 'all',
    formatFilter: 'all',
    query: '',
    selection: [],
    importing: null,
    coverUrl: () => null,
    onViewChange: (view) => change({ view }),
    onSortChange: (sort, sortDir) => change({ sort, sortDir }),
    onFilterChange: (filter) => change({ filter }),
    onFormatFilterChange: (formatFilter) => change({ formatFilter }),
    onQueryChange: (query) => change({ query }),
    onSelectionChange: (selection) => change({ selection }),
    onRevealed: () => change({ reveal: null }),
    onOpen: vi.fn(),
    // Later, as over IPC: the dialog has closed and given the focus back by then.
    onRemove: (ids) =>
      void setTimeout(() =>
        setState((s) => ({ ...s, books: s.books.filter((b) => !ids.includes(b.id)) })),
      ),
    onAddBooks: vi.fn(),
    ...state,
  };
  useLayoutEffect(() => {
    set = change;
    now = props;
  });
  return <LibraryView {...props} />;
}
const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));
const start = async (initial: Partial<LibraryViewProps> & { books: BookRecord[] }) => {
  await act(async () => root.render(<Live initial={initial} />));
  await settle();
};
const change = async (over: Partial<LibraryViewProps>) => {
  await act(async () => set(over));
  await settle();
};
const listbox = () => document.querySelector<HTMLElement>('[role=listbox]')!;
const scroller = () => document.querySelector<HTMLElement>('main > div:last-child')!;
const search = () => document.querySelector<HTMLInputElement>('[role=searchbox]')!;
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    for (const type of ['keydown', 'keyup'])
      el.dispatchEvent(
        new KeyboardEvent(type, { key: k, code: k, bubbles: true, cancelable: true, ...init }),
      );
  });
const press = async (name: string) => {
  button(name).focus();
  await act(async () => button(name).click());
  await settle();
};
const activeId = () =>
  document.getElementById(listbox().getAttribute('aria-activedescendant') ?? '')?.dataset.bookId;
const byTitle = (title: string) => all.find((b) => b.title === title)!.id;
const pick = (id: string) =>
  act(async () => document.querySelector<HTMLElement>(`[data-book-id="${id}"]`)!.click());
const scrollTo = (top: number) =>
  act(async () => {
    scroller().scrollTop = top;
    scroller().dispatchEvent(new Event('scroll'));
  });

it('Enter and ArrowDown in the search box go to the first result, not to an old place', async () => {
  for (const k of ['Enter', 'ArrowDown']) {
    await start({ books: many });
    await pick('m20');
    await change({ query: 'odd' }); // which that book is not
    await key(search(), k);
    expect(now.selection, k).toEqual(['m1']);
    expect(activeId()).toBe('m1');
    expect(document.activeElement).toBe(listbox());
    await act(async () => root.render(null));
  }
});

it('Escape in an empty search box only leaves it', async () => {
  await start({ books: all });
  search().focus();
  await key(search(), 'Escape');
  expect(document.activeElement).toBe(listbox());
  expect(now.selection).toEqual([]);
});

it('a removed book gives its place to the next one, in a new order too', async () => {
  await start({ books: many });
  await pick('m9');
  await change({ sortDir: 'desc' });
  await change({ sortDir: 'asc' });
  await change({ selection: [], books: many.filter((b) => b.id !== 'm9') });
  await key(listbox(), 'ArrowRight');
  expect(now.selection).toEqual(['m10']);
});

it('another search, filter or order starts at its first row', async () => {
  for (const over of [{ query: 'odd' }, { filter: 'unread' }, { sortDir: 'desc' }] as const) {
    await start({ books: many });
    await scrollTo(5000);
    await change(over);
    expect(scroller().scrollTop, JSON.stringify(over)).toBe(LIST_AT);
    await act(async () => root.render(null));
  }
});

it('… or at the selected book it still has, and stays put when only the books change', async () => {
  await start({ books: many, view: 'list' });
  await pick('m5');
  await scrollTo(9000);
  await change({ books: [...many] });
  expect(scroller().scrollTop).toBe(9000);
  await change({ sortDir: 'desc' });
  const top = LIST_AT + (400 - 1 - 5) * ROW;
  expect(scroller().scrollTop).toBeLessThanOrEqual(top);
  expect(scroller().scrollTop + 800).toBeGreaterThanOrEqual(top + ROW);
  await scrollTo(scroller().scrollTop); // jsdom sends no event of its own
  expect(activeId()).toBe('m5');
});

it('the active book stays where it is in the window when the view changes', async () => {
  await start({ books: many });
  const { columns, stride } = gridMetrics(WIDTH);
  await scrollTo(LIST_AT + 10 * stride - 100);
  const id = `m${10 * columns}`;
  await pick(id);
  await key(listbox(), '2', { code: 'Digit2', ctrlKey: true });
  await settle();
  expect(now.view).toBe('list');
  expect(LIST_AT + 10 * columns * ROW - scroller().scrollTop).toBe(100);
  expect(activeId()).toBe(id);
  // Scrolled away from it: the first book in view.
  await scrollTo(LIST_AT + 100 * ROW);
  await key(listbox(), '1', { code: 'Digit1', ctrlKey: true });
  await settle();
  expect(scroller().scrollTop).toBe(LIST_AT + Math.floor(100 / columns) * stride);
});

it('Shift extends a selection that was there before the library was shown', async () => {
  await start({ books: many, selection: ['m3'] });
  await key(listbox(), 'ArrowRight', { shiftKey: true });
  await key(listbox(), 'ArrowRight', { shiftKey: true });
  expect(now.selection).toEqual(['m3', 'm4', 'm5']);
});

it('Shift extends from what an import selected, not from an earlier click', async () => {
  await start({ books: many });
  await pick('m0');
  await change({ selection: ['m6', 'm7'], reveal: { ids: ['m6', 'm7'] } });
  await key(listbox(), 'ArrowRight', { shiftKey: true });
  expect(now.selection).toEqual(['m6', 'm7']);
  await key(listbox(), 'ArrowRight', { shiftKey: true });
  expect(now.selection).toEqual(['m6', 'm7', 'm8']);
});

it('shows what an import brought while another screen was in front, once', async () => {
  await start({
    books: many,
    view: 'list',
    selection: ['m300'],
    reveal: { ids: ['m300'] },
    scrollTop: 50,
  });
  expect(scroller().scrollTop).toBe(LIST_AT + 301 * ROW - 800);
  expect(now.reveal).toBeNull();
});

it('focus goes to the list when the button that brought it back is gone', async () => {
  await start({ books: all, query: 'zzz' });
  await press('Clear search');
  expect(document.activeElement).toBe(listbox());
  await change({ query: 'zzz', filter: 'finished' });
  await press('Clear search');
  expect(document.activeElement).toBe(listbox());
  await change({ books: all.filter((b) => !b.finishedAt) });
  expect(document.activeElement).toBe(button('Clear filters'));
  await press('Clear filters');
  expect(document.activeElement).toBe(listbox());
});

it('focus goes to the message when the last book of a filter is removed', async () => {
  await start({ books: all, filter: 'reading' });
  listbox().focus();
  await key(listbox(), 'a', { code: 'KeyA', ctrlKey: true });
  await key(listbox(), 'Delete');
  await settle();
  await press(`Remove ${now.selection.length} books`);
  expect(host.textContent).toContain('No reading books');
  expect(document.activeElement).toBe(button('Clear filters'));
});

it('focus goes to the list when the shelf card it came from is removed', async () => {
  await start({ books: all });
  const card = document.querySelector<HTMLElement>('[data-continue]')!;
  const id = card.dataset.continue!;
  card.focus();
  await act(async () => {
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  });
  await settle();
  const remove = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].at(-1)!;
  await act(async () => remove.click());
  await settle();
  await press('Remove book');
  expect(now.books.some((b) => b.id === id)).toBe(false);
  expect(document.activeElement).toBe(listbox());
});

it('a menu opened with a key starts on its first command and gives the focus back', async () => {
  await start({ books: all });
  const card = document.querySelector<HTMLElement>('[data-continue]')!;
  const open = {
    list: async () => {
      await pick(byTitle('Dune'));
      listbox().focus();
      await key(listbox(), 'F10', { shiftKey: true });
    },
    card: async () => {
      card.focus();
      await act(async () => {
        card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      });
    },
  };
  for (const [name, from] of [
    ['list', listbox()],
    ['card', card],
  ] as const) {
    await open[name]();
    await settle();
    expect(document.activeElement!.getAttribute('role'), name).toBe('menuitem');
    expect(document.activeElement!.textContent, name).toMatch(/^Open/);
    await key(document.activeElement!, 'Escape');
    await settle();
    expect(document.querySelector('[role=menu]'), name).toBeNull();
    expect(document.activeElement, name).toBe(from);
  }
});

it('at the top the view changes without a jump, but a selected book stays in view', async () => {
  headings = 28; // they come with the list, and move the first book down
  const show = async (to: '1' | '2') => {
    await key(listbox(), to, { code: `Digit${to}`, ctrlKey: true });
    await settle();
  };
  await start({ books: many });
  await show('2');
  expect(now.view).toBe('list');
  expect(scroller().scrollTop).toBe(0);
  await show('1');
  expect(scroller().scrollTop).toBe(0);
  const { columns } = gridMetrics(WIDTH);
  await pick(`m${2 * columns - 1}`); // second row of the grid, too far down for the list
  await show('2');
  const top = LIST_AT + headings + (2 * columns - 1) * ROW;
  expect(top - scroller().scrollTop).toBeLessThanOrEqual(800 - ROW);
});

it('marks the book that takes a while to open', async () => {
  const id = all.find((b) => b.lastOpenedAt && !b.finishedAt && !b.fileMissing)!.id;
  await start({ books: all });
  const said = () =>
    [...document.querySelectorAll('[role=status]')].map((e) => e.textContent).join('');
  await change({ opening: id });
  const title = all.find((b) => b.id === id)!.title;
  expect(said()).toContain(`Opening “${title}”…`);
  const card = document.querySelector(`[data-book-id="${id}"]`)!;
  expect(card.getAttribute('aria-busy')).toBe('true');
  expect(card.textContent).toContain('Opening…');
  expect(document.querySelectorAll('[role=option][aria-busy=true]')).toHaveLength(1);
  await change({ view: 'list' });
  expect(document.querySelector(`[data-book-id="${id}"]`)!.textContent).toContain('Opening…');
  await change({ opening: null });
  expect(document.body.textContent).not.toContain('Opening');
});

it('Escape clears the selection, then the search, and leaves the rest to the window', async () => {
  await start({ books: many, query: 'odd' });
  await pick('m21');
  listbox().focus();
  await key(listbox(), 'Escape');
  expect(now).toMatchObject({ selection: [], query: 'odd' });
  await key(listbox(), 'Escape');
  expect(now.query).toBe('');
  const last = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
  await act(async () => void listbox().dispatchEvent(last));
  expect(last.defaultPrevented).toBe(false);
});

it('shows the way to clear the search for as long as there is one', async () => {
  await start({ books: many, query: 'odd' });
  listbox().focus();
  const clear = document.querySelector<HTMLElement>('[aria-label="Clear search"]')!;
  await act(async () => clear.click());
  expect(now.query).toBe('');
  expect(document.activeElement).toBe(search());
});

it('is one empty background: a press on it clears the selection and leaves the keyboard on the list', async () => {
  await start({ books: many });
  for (const at of ['h1', '[aria-label="Show"]', 'main > div:last-child']) {
    await pick('m3');
    (document.activeElement as HTMLElement).blur(); // the browser does, on a press there
    await act(async () => {
      const el = document.querySelector<HTMLElement>(at)!;
      el.click();
      el.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    await settle();
    expect(now.selection, at).toEqual([]);
    expect(document.activeElement, at).toBe(listbox());
  }
  await pick('m3');
  await press('Reading');
  expect(now.selection).toEqual(['m3']);
});

it('gives the keyboard to the books that Add books brought, unless it is somewhere else by then', async () => {
  await start({ books: many });
  button('Add books').focus();
  await change({ selection: ['m5'], reveal: { ids: ['m5'] } });
  expect(document.activeElement).toBe(listbox());
  search().focus();
  await change({ selection: ['m6'], reveal: { ids: ['m6'] } });
  expect(document.activeElement).toBe(search());
  await change({ selection: ['m7'], reveal: { ids: ['m7'], asked: true } });
  expect(document.activeElement).toBe(listbox());
});

it('a key of the reader’s own for something here is not taken by going back', async () => {
  const add = vi.fn();
  const before = useSettings.getState().settings;
  const own = (keybindings: Keybindings) =>
    act(async () => useSettings.setState({ settings: { ...before, keybindings } }));
  const press = () => {
    const e = new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', ctrlKey: true, bubbles: true, cancelable: true });
    listbox().dispatchEvent(e);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    return e.defaultPrevented;
  };
  try {
    await start({ books: all, onAddBooks: add });
    expect(press()).toBe(true); // nothing to go back to, and never the browser's own
    expect(add).not.toHaveBeenCalled();
    await own({ 'library.import': ['Ctrl+W'] });
    press();
    expect(add).toHaveBeenCalledTimes(1);
    // Given to both, as older versions let it be saved.
    await own({ 'library.import': ['Ctrl+W'], 'book.close': ['Ctrl+W'] });
    await change({ selection: [now.books[0]!.id] }); // the list has other keys now, after those of the app
    press();
    expect(add).toHaveBeenCalledTimes(2);
  } finally {
    useSettings.setState({ settings: before });
  }
});
