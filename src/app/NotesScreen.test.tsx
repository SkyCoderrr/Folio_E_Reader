// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Annotation, AnnotationPatch } from '@contract/types';
import { noteEditor } from '../features/notes/noteEditor';
import { noteStore } from '../features/notes/noteStore';
import { noteRow } from '../features/notes/testRows';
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
let props: {
  bookId: string | null;
  onBack: ReturnType<typeof vi.fn>;
  onOpen: ReturnType<typeof vi.fn>;
};
const show = (bookId: string | null = null) => {
  props = { bookId, onBack: vi.fn(), onOpen: vi.fn(async () => true) };
  return act(async () => root.render(createElement(NotesScreen, props as never)));
};
const quotes = () =>
  [...document.querySelectorAll<HTMLElement>('[data-note-row]')].map((r) => r.dataset.noteRow);
const row = (id: string) => document.querySelector<HTMLElement>(`[data-note-row="${id}"]`)!;
const named = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name,
  )!;
const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  act(
    async () =>
      void el.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }),
      ),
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
  expect(props.onOpen).toHaveBeenCalledWith(rows[2]);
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
it('is there as it was after a book was opened from it, and new after Back', async () => {
  await show();
  await type(document.querySelector<HTMLInputElement>('[role=searchbox]')!, 'rabbit');
  await act(async () => row('1').click());
  await act(async () => root.render(null));
  await show();
  expect(quotes()).toEqual(['1']);
  expect(row('1').getAttribute('aria-current')).toBe('true');
  await act(async () => root.render(null));
  await show();
  expect(quotes()).toEqual(['1', '2', '3']);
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
  expect(props.onBack).not.toHaveBeenCalled();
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
  expect(document.activeElement).toBe(document.querySelector('[data-notes-page]'));
  await act(async () => void overlays.dismissTop()); // Escape
  expect(props.onBack).toHaveBeenCalledOnce();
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
