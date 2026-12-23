// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Annotation, AnnotationPatch } from '@contract/types';
import { noteEditor } from '../features/notes/noteEditor';
import { noteStore } from '../features/notes/noteStore';
import { noteRow } from '../features/notes/testRows';
import { useLibrary } from '../state/libraryStore';
import { here, useNavigation, useNavigationKeys } from '../state/navigation';
import { overlays } from '../state/overlayStore';
import { NotesScreen } from './NotesScreen';

const ipc = vi.hoisted(() => ({
  annotationsList: vi.fn(),
  annotationUpdate: vi.fn(),
  annotationRemove: vi.fn(),
  textExport: vi.fn(),
}));
vi.mock('../ipc/commands', async (original) => ({ ...(await original<object>()), ...ipc }));
vi.mock('../ui/TitleBar', () => ({
  TitleBar: ({ leading, title }: { leading: React.ReactNode; title: React.ReactNode }) => (
    <header>
      {leading}
      {title}
    </header>
  ),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const [A, B] = ['a', 'b'].map((c) => c.repeat(32)) as [string, string];
const rows = [
  noteRow('1', { bookId: A, quote: 'White rabbit', note: 'late' }),
  noteRow('2', { bookId: A, quote: 'Cheshire cat', color: 'rose' }),
  noteRow('3', { bookId: B, quote: 'Single man' }),
];
const root = createRoot(document.body.appendChild(document.createElement('div')));
/** As MainApp shows it, with the keys every screen has. */
function Shown() {
  useNavigationKeys(quit);
  const { screen } = useNavigation();
  return screen.kind === 'notes' ? createElement(NotesScreen, screen) : null;
}
const quit = () => undefined;
const open = vi.fn<(bookId: string, noteId?: string | null) => Promise<boolean>>();
const show = (bookId: string | null = null) => {
  useNavigation.setState({ screen: { kind: 'notes', bookId } });
  return act(async () => root.render(createElement(Shown)));
};
const quotes = () =>
  [...document.querySelectorAll<HTMLElement>('[data-row]')].map((r) => r.dataset.row);
const row = (id: string) => document.querySelector<HTMLElement>(`[data-row="${id}"]`)!;
const named = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name,
  )!;
const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  act(
    async () => {
      for (const type of ['keydown', 'keyup'])
        el.dispatchEvent(
          new KeyboardEvent(type, { key: k, code: k, bubbles: true, cancelable: true, ...init }),
        );
    },
  );
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  noteEditor.discard();
  overlays.reset();
  open.mockResolvedValue(true);
  useLibrary.setState({ open });
  ipc.annotationsList.mockResolvedValue({
    annotations: rows,
    books: [
      { bookId: A, title: 'Alice', author: 'Carroll' },
      { bookId: B, title: 'Pride', author: null },
    ],
  });
  ipc.annotationUpdate.mockImplementation(async (from: Annotation, patch: AnnotationPatch) => ({
    ...from,
    ...patch,
  }));
  ipc.annotationRemove.mockResolvedValue(null);
});
afterEach(() => act(async () => root.render(null)));

it('shows the highlights of all books under their titles, and opens a book at one', async () => {
  await show();
  expect([...document.querySelectorAll('h2')].map((h) => h.textContent)).toEqual([
    'Alice',
    'Pride',
  ]);
  expect(quotes()).toEqual(['1', '2', '3']);
  await act(async () => row('3').click());
  expect(open).toHaveBeenCalledWith(B, '3');
});
it('shows one book, and the others when asked', async () => {
  await show(B);
  expect(quotes()).toEqual(['3']);
  await act(async () => named('Show all books').click());
  expect(quotes()).toEqual(['1', '2', '3']);
});
it('narrows by text and by colour, and says when nothing is left', async () => {
  await show();
  const field = document.querySelector<HTMLInputElement>('[role=searchbox]')!;
  await type(field, 'LATE');
  expect(quotes()).toEqual(['1']);
  expect(document.querySelector('[role=status]')!.textContent).toBe('1 of 3');
  await act(async () => named('Rose').click());
  expect(document.body.textContent).toContain('Nothing found');
  await act(async () => named('Show all').click());
  expect(quotes()).toEqual(['1', '2', '3']);
  expect(document.activeElement).toBe(field);
});
it('is there as it was after a book was opened from it, with the keyboard on the row', async () => {
  await show();
  await type(document.querySelector<HTMLInputElement>('[role=searchbox]')!, 'rabbit');
  await act(async () => row('1').click());
  await act(async () => root.render(null)); // the book
  await act(async () => root.render(createElement(Shown)));
  expect(quotes()).toEqual(['1']);
  expect(row('1').getAttribute('aria-current')).toBe('true');
  expect(document.activeElement).toBe(row('1'));
  await act(async () => root.render(null));
  await show(); // from the library
  expect(quotes()).toEqual(['1', '2', '3']);
});
it('has the keyboard on the list, and Ctrl+F leads to the search field', async () => {
  await show();
  const list = row('1').closest('section')!.parentElement!;
  expect(document.activeElement).toBe(list);
  await key(list, 'ArrowDown');
  expect(document.activeElement).toBe(row('1'));
  await key(row('1'), 'f', { code: 'KeyF', ctrlKey: true });
  expect(document.activeElement).toBe(document.querySelector('[role=searchbox]'));
});
it('Escape takes the card, the search and the screen, one per press, wherever the focus is', async () => {
  await show();
  const field = document.querySelector<HTMLInputElement>('[role=searchbox]')!;
  await type(field, 'rabbit');
  await key(row('1'), 'F2');
  await type(document.querySelector('textarea')!, 'typed');
  field.focus();
  await key(field, 'Escape');
  expect(document.body.textContent).toContain('changes that are not saved');
  expect(document.activeElement).toBe(document.querySelector('textarea'));
  await act(async () => named('Discard').click());
  await key(row('1'), 'Escape');
  expect(field.value).toBe('');
  expect(here()).toBe('notes');
  await key(row('1'), 'Escape');
  expect(here()).toBe('library');
});
it('Back asks about a note that is not saved, by every way', async () => {
  await show();
  await key(row('1'), 'F2');
  await type(document.querySelector('textarea')!, 'typed');
  row('2').focus();
  const asks = () => {
    expect(here()).toBe('notes');
    expect(document.body.textContent).toContain('changes that are not saved');
    expect(document.activeElement).toBe(document.querySelector('textarea'));
    noteEditor.edit({}); // goes on writing
    row('2').focus();
  };
  await key(row('2'), 'w', { code: 'KeyW', ctrlKey: true });
  asks();
  await key(row('2'), 'ArrowLeft', { altKey: true });
  asks();
  await act(async () => named('Back to library').click());
  asks();
  await act(async () => void window.dispatchEvent(new MouseEvent('mouseup', { button: 3, cancelable: true })));
  asks();
  await act(async () => named('Discard')?.click());
});
it('goes through the rows, removes and edits with the keyboard', async () => {
  await show();
  const field = document.querySelector<HTMLInputElement>('[role=searchbox]')!;
  field.focus();
  await key(field, 'ArrowDown');
  expect(document.activeElement).toBe(row('1'));
  await key(row('1'), 'ArrowDown');
  await key(row('2'), 'Delete');
  expect(quotes()).toEqual(['1', '3']);
  expect(document.activeElement).toBe(row('3')); // the row in its place, so that Delete can go on
  await key(row('3'), 'ArrowUp');
  await key(row('1'), 'ArrowUp');
  expect(document.activeElement).toBe(field);

  row('1').focus();
  await key(row('1'), 'F2');
  const note = document.querySelector('textarea')!;
  expect(document.activeElement).toBe(note);
  expect(note.value).toBe('late');
  await type(note, 'too late');
  await key(note, 'Escape');
  expect(document.body.textContent).toContain('changes that are not saved');
  expect(here()).toBe('notes');
  await key(note, 'Enter', { ctrlKey: true });
  await act(() => noteStore.settled());
  expect(document.querySelector('textarea')).toBeNull();
  expect(row('1').textContent).toContain('too late');
});
it('does not save or close on the keys of an input method', async () => {
  await show();
  await key(row('1'), 'F2');
  const note = document.querySelector('textarea')!;
  await key(note, 'Escape', { isComposing: true });
  await key(note, 'Enter', { ctrlKey: true, isComposing: true });
  expect(document.querySelector('textarea')).toBe(note);
  expect(ipc.annotationUpdate).not.toHaveBeenCalled();
});
it('has a way on when the list cannot be read, and words for an empty one', async () => {
  ipc.annotationsList.mockRejectedValueOnce({ code: 'DB_ERROR', message: '' });
  await show();
  expect(document.querySelector('[role=alert]')!.textContent).toContain('could not be read');
  ipc.annotationsList.mockResolvedValueOnce({ annotations: [], books: [] });
  await act(async () => named('Try again').click());
  expect(document.body.textContent).toContain('No highlights yet');
  await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector('main')));
  await key(document.activeElement!, 'Escape');
  expect(here()).toBe('library');
});
it('draws only the first rows of a long list, and more when it is scrolled', async () => {
  ipc.annotationsList.mockResolvedValue({
    annotations: Array.from({ length: 1000 }, (_, i) => noteRow(String(i + 1), { bookId: A })),
    books: [{ bookId: A, title: 'Alice', author: null }],
  });
  await show();
  const first = quotes().length;
  expect(first).toBeLessThan(200);
  await act(
    async () =>
      void document
        .querySelector('section')!
        .parentElement!.dispatchEvent(new Event('scroll', { bubbles: true })),
  );
  expect(quotes().length).toBeGreaterThan(first);
});
it('a list that is scrolled down keeps its place when a key leads into it; a new filter starts at its top', async () => {
  await show();
  const list = document.querySelector('section')!.parentElement!;
  list.style.overflowY = 'auto';
  // Rows of 100 px in a window of 150.
  const rect = (top: number, height: number) => ({ top, bottom: top + height, height }) as DOMRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const at = quotes().indexOf(this.dataset.row);
    return at < 0 ? rect(0, 150) : rect(at * 100 - list.scrollTop, 100);
  });
  list.scrollTop = 100;
  const field = document.querySelector<HTMLInputElement>('input')!;
  field.focus();
  await key(field, 'ArrowDown');
  expect(document.activeElement).toBe(row(quotes()[1]!));
  await type(field, 'a');
  expect(quotes().length).toBeGreaterThan(1);
  expect(list.scrollTop).toBe(0);
});
