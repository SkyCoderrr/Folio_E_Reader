// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { BookRecord } from '@contract/types';
import { sampleBooks } from '../../dev/sampleBooks';

vi.mock('../../ui/TitleBar', () => ({
  TitleBar: ({ actions }: { actions: ReactNode }) => <div>{actions}</div>,
}));

import { LibraryView, type LibraryViewProps } from './LibraryView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no layout: the library measures its own width.
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1200 });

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
  document.body.innerHTML = '';
});

function render(books: BookRecord[], over: Partial<LibraryViewProps> = {}) {
  const props: LibraryViewProps = {
    books,
    view: 'grid',
    sort: 'title',
    sortDir: 'asc',
    filter: 'all',
    formatFilter: 'all',
    query: '',
    selection: [],
    importing: null,
    coverUrl: () => null,
    onViewChange: vi.fn(),
    onSortChange: vi.fn(),
    onFilterChange: vi.fn(),
    onFormatFilterChange: vi.fn(),
    onQueryChange: vi.fn(),
    onSelectionChange: vi.fn(),
    onOpen: vi.fn(),
    onRemove: vi.fn(),
    onAddBooks: vi.fn(),
    ...over,
  };
  act(() => root.render(<LibraryView {...props} />));
  return props;
}
const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  act(() => {
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true, ...init }),
    );
  });
const all = sampleBooks(1_000_000_000_000);
const listbox = () => host.querySelector('[role=listbox]')!;
const option = (id: string) => host.querySelector<HTMLElement>(`[data-book-id="${id}"]`)!;
const button = (name: string) =>
  [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name,
  )!;
const menu = async (el: Element) => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  });
  return [...document.body.querySelectorAll<HTMLElement>('[role=menuitem]')];
};

it('renders the empty state with an Add books button that has the keyboard', () => {
  const p = render([]);
  expect(host.textContent).toContain('Your library is empty');
  expect(host.textContent).toContain('Drop EPUB or TXT files anywhere in this window');
  expect(document.activeElement).toBe(button('Add books'));
  act(() => button('Add books').click());
  expect(p.onAddBooks).toHaveBeenCalledOnce();
});

it('says the library is loading or failed instead of empty', () => {
  render([], { status: 'loading' });
  expect(host.textContent).not.toContain('empty');
  expect(host.querySelector('[aria-label="Loading your library…"]')).toBeTruthy();
  const onRetry = vi.fn();
  render([], { status: 'error', problem: 'It broke.', onRetry });
  expect(host.querySelector('[role=alert]')!.textContent).toContain('It broke.');
  expect(host.textContent).not.toContain('empty');
  act(() => button('Try again').click());
  expect(onRetry).toHaveBeenCalledOnce();
});

it('Enter opens the active book', () => {
  const p = render(all.slice(0, 3), { selection: [all[1]!.id] });
  key(listbox(), 'Enter');
  expect(p.onOpen).toHaveBeenCalledWith(all[1]!.id);
});

it('Enter and Delete on a button are the button’s, not the selected book’s', () => {
  const p = render(all.slice(0, 3), { selection: [all[1]!.id], onStats: vi.fn() });
  for (const name of ['Reading stats', 'Unread', 'Add books']) {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    act(() => void button(name).dispatchEvent(event));
    expect(event.defaultPrevented, name).toBe(false); // else the browser does not press it
    key(button(name), 'Delete');
  }
  expect(p.onOpen).not.toHaveBeenCalled();
  expect(document.querySelector('[role=dialog]')).toBeNull();
});

it('Delete asks for confirmation, then removes', () => {
  const p = render(all.slice(0, 3), { selection: [all[0]!.id] });
  key(listbox(), 'Delete');
  expect(p.onRemove).not.toHaveBeenCalled();
  expect(document.querySelector('[role=dialog]')!.textContent).toContain('reading statistics');
  act(() => button('Remove book').click());
  expect(p.onRemove).toHaveBeenCalledWith([all[0]!.id]);
});

it('never removes books that a search or a filter hides', () => {
  const dune = all.find((b) => b.title === 'Dune')!;
  const p = render(all, { selection: all.map((b) => b.id), query: 'Dune' });
  key(listbox(), 'Delete');
  const dialog = document.querySelector('[role=dialog]')!;
  expect(dialog.textContent).toContain('Remove “Dune”?');
  act(() => button('Remove book').click());
  expect(p.onRemove).toHaveBeenCalledExactlyOnceWith([dune.id]);
});

it('the menu of a hidden-heavy selection acts on the visible books and counts them', async () => {
  const finished = all.filter((b) => b.finishedAt !== null);
  const p = render(all, {
    selection: all.map((b) => b.id),
    filter: 'finished',
    onSetFinished: vi.fn(),
  });
  const items = await menu(option(finished[0]!.id));
  expect(items.map((i) => i.textContent)).toEqual([
    `Mark ${finished.length} books as not finished`,
    `Remove ${finished.length} books…Del`,
  ]);
  await act(async () => items[0]!.click());
  const [ids, value] = vi.mocked(p.onSetFinished!).mock.calls[0]!;
  expect([...ids].sort()).toEqual(finished.map((b) => b.id).sort());
  expect(value).toBe(false);
});

it('names the books in a confirmation for several', () => {
  render(all, { selection: all.slice(0, 8).map((b) => b.id) });
  key(listbox(), 'Delete');
  const text = document.querySelector('[role=dialog]')!.textContent!;
  expect(text).toContain('Remove 8 books?');
  expect(text).toContain(all[0]!.title);
  expect(text).toContain('and 3 more');
});

it('a book’s menu offers Open, the finished mark, Details and Remove', async () => {
  const book = all.find((b) => b.title === 'Dune')!;
  const p = render(all, {
    onSetFinished: vi.fn(),
    onEncoding: vi.fn(),
    onChapterDetection: vi.fn(),
  });
  const items = await menu(option(book.id));
  expect(items.map((i) => i.textContent)).toEqual([
    'OpenEnter',
    'Mark as finished',
    'Details',
    'Remove…Del',
  ]);
  await act(async () => items[2]!.click());
  const dialog = document.querySelector('[role=dialog]')!;
  for (const text of ['Dune', 'Frank Herbert', 'Dune.epub', 'English', 'EPUB'])
    expect(dialog.textContent).toContain(text);
  act(() => button('Open').click());
  expect(p.onOpen).toHaveBeenCalledWith(book.id);
});

it('continues the latest book with one click, only while nothing narrows the list', () => {
  const p = render(all);
  const card = host.querySelector<HTMLElement>('[data-continue]')!;
  const latest = all
    .filter((b) => b.lastOpenedAt && !b.finishedAt && !b.fileMissing)
    .sort((a, b) => b.lastOpenedAt! - a.lastOpenedAt!)[0]!;
  expect(card.dataset.continue).toBe(latest.id);
  act(() => card.click());
  expect(p.onOpen).toHaveBeenCalledWith(latest.id);
  render(all, { query: 'a' });
  expect(host.querySelector('[data-continue]')).toBeNull();
});

it('names the active option for screen readers and keeps its row in the page', () => {
  const p = render(all.slice(0, 4), { selection: [all[2]!.id] });
  const id = listbox().getAttribute('aria-activedescendant')!;
  expect(document.getElementById(id)!.dataset.bookId).toBe(all[2]!.id);
  expect(option(all[2]!.id).getAttribute('aria-label')).toContain('Jane Austen');
  key(listbox(), 'End');
  expect(p.onSelectionChange).toHaveBeenCalledWith([expect.any(String)]);
});

it('renders only the rows near the view of a large library', () => {
  const many = Array.from({ length: 3000 }, (_, i) => ({
    ...all[2]!,
    id: `m${i}`,
    title: `Book ${i}`,
  }));
  for (const view of ['grid', 'list'] as const) {
    render(many, { view });
    const rendered = host.querySelectorAll('[role=option]');
    expect(rendered.length).toBeGreaterThan(5);
    expect(rendered.length).toBeLessThan(120);
    expect(rendered[0]!.getAttribute('aria-setsize')).toBe('3000');
  }
});

it('says what the list is narrowed to, and offers the way out of each', () => {
  const p = render(all, { query: 'zzz', filter: 'finished', formatFilter: 'txt' });
  expect(host.textContent).toContain('No finished TXT books match “zzz”.');
  act(() => button('Clear search').click());
  expect(p.onQueryChange).toHaveBeenCalledWith('');
  act(() => button('Clear filters').click());
  expect(p.onFilterChange).toHaveBeenCalledWith('all');
  expect(p.onFormatFilterChange).toHaveBeenCalledWith('all');
});

it('sorts by every column from the header, and shows the order that is active', () => {
  const p = render(all, {
    view: 'list',
    columnSort: { key: 'format', dir: 'asc' },
    onColumnSortChange: vi.fn(),
  });
  expect(button('Sort: Format, A to Z')).toBeTruthy();
  expect(button('Title').getAttribute('aria-pressed')).toBe('false');
  expect(button('Format, A to Z').tabIndex).toBe(0);
  act(() => button('Format, A to Z').click());
  expect(p.onColumnSortChange).toHaveBeenCalledWith({ key: 'format', dir: 'desc' });
  act(() => button('Title').click());
  expect(p.onSortChange).toHaveBeenCalledWith('title', 'asc');
});

it('typing jumps to a title', () => {
  const p = render(all);
  key(listbox(), 'w', { code: 'KeyW' });
  const walden = all.find((b) => b.title === 'Walden')!;
  expect(p.onSelectionChange).toHaveBeenCalledWith([walden.id]);
});

it('shows a generated cover when the image does not load', () => {
  render(all.slice(2, 3), { coverUrl: () => 'gone.jpg' });
  const img = option(all[2]!.id).querySelector('img')!;
  act(() => void img.dispatchEvent(new Event('error')));
  expect(option(all[2]!.id).querySelector('img')).toBeNull();
  expect(option(all[2]!.id).querySelector('[data-testid=cover]')!.textContent).toContain(
    'Jane Austen',
  );
});

it('uses the specified drop invitation', async () => {
  const { DropOverlay } = await import('./DropOverlay');
  act(() => root.render(<DropOverlay visible />));
  expect(host.textContent).toBe('Drop to add to library');
});

it('the details say the time left as the rest of the app does', async () => {
  const book = sampleBooks().find((b) => b.lastOpenedAt && !b.finishedAt && !b.fileMissing)!;
  render([book], { selection: [book.id], timeLeftMs: { [book.id]: 20_000 } });
  const items = await menu(option(book.id));
  await act(async () => items.find((i) => i.textContent === 'Details')!.click());
  expect(document.querySelector('[role=dialog]')!.textContent).toContain('Less than a minute left');
});
