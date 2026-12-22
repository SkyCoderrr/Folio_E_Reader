// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BookRecord } from '@contract/types';
import { noteEditor } from '../notes/noteEditor';
import { noteRow } from '../notes/testRows';
import { RemoveBooksDialog } from './RemoveBooksDialog';

const ipc = vi.hoisted(() => ({
  annotationsCount: vi.fn(),
  annotationsList: vi.fn(),
  textExport: vi.fn(),
}));
vi.mock('../../ipc/commands', async (original) => ({ ...(await original<object>()), ...ipc }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const [A, B, C] = ['a', 'b', 'c'].map((c) => c.repeat(32)) as [string, string, string];
const books = [A, B].map((id, i) => ({ id, title: `Book ${i}` }) as BookRecord);
const root = createRoot(document.body.appendChild(document.createElement('div')));
const show = (of: BookRecord[], onRemove = vi.fn()) =>
  act(async () =>
    root.render(createElement(RemoveBooksDialog, { books: of, onClose: vi.fn(), onRemove })),
  );
const text = () => document.querySelector('[role=dialog]')!.textContent!;
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === name);

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => act(async () => root.render(null)));

it('says how many highlights and notes go with the books', async () => {
  const said = () => document.querySelector('[role=dialog] strong')!.closest('p')!.textContent;
  ipc.annotationsCount.mockResolvedValue([
    { bookId: A, highlights: 10, notes: 1 },
    { bookId: B, highlights: 2, notes: 0 },
  ]);
  await show(books);
  expect(ipc.annotationsCount).toHaveBeenCalledWith([A, B]);
  expect(said()).toBe('12 highlights and 1 note go with them.');
  ipc.annotationsCount.mockResolvedValue([{ bookId: A, highlights: 1, notes: 1 }]);
  await show(books.slice(0, 1));
  expect(said()).toBe('1 highlight and 1 note go with it.');
  ipc.annotationsCount.mockResolvedValue([{ bookId: B, highlights: 1, notes: 0 }]);
  await show(books.slice(1));
  expect(said()).toBe('1 highlight goes with it.');
});
it('says nothing of them when there are none', async () => {
  ipc.annotationsCount.mockResolvedValue([]);
  await show(books.slice(0, 1));
  expect(text()).not.toContain('ighlight');
  expect(button('Export first…')).toBeUndefined();
});
it('does not hide that it could not count them', async () => {
  ipc.annotationsCount.mockRejectedValue({ code: 'DB_ERROR', message: '' });
  await show(books);
  expect(text()).toContain('Highlights and notes go too, if there are any.');
});
it('exports those of the books to be removed, and removes nothing yet', async () => {
  ipc.annotationsCount.mockResolvedValue([{ bookId: A, highlights: 1, notes: 0 }]);
  ipc.annotationsList.mockResolvedValue({
    annotations: [
      noteRow('1', { bookId: C, quote: 'Not this' }),
      noteRow('2', { bookId: A, quote: 'This' }),
    ],
    books: [
      { bookId: C, title: 'Stays', author: null },
      { bookId: A, title: 'Book 0', author: null },
    ],
  });
  ipc.textExport.mockResolvedValue('C:\\x\\Book 0 – notes.md');
  const onRemove = vi.fn();
  await show(books, onRemove);
  await act(async () => button('Export first…')!.click());
  const [name, body] = ipc.textExport.mock.calls[0] as [string, string];
  expect(name).toBe('Book 0 – notes.md');
  expect(body).toContain('> This');
  expect(body).not.toContain('Not this');
  expect(onRemove).not.toHaveBeenCalled();
  expect(button('Remove 2 books')).toBeTruthy();
});
it('says that a note goes too that could not be saved, and copies it', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  ipc.annotationsCount.mockResolvedValue([]);
  await noteEditor.open({ row: noteRow('3', { bookId: A }) });
  await show(books.slice(0, 1));
  expect(text()).not.toContain('could not be saved');
  await act(async () => root.render(null));
  noteEditor.edit({ text: 'Only here' });
  await show(books.slice(1));
  expect(text()).not.toContain('could not be saved');
  await act(async () => root.render(null));
  await show(books.slice(0, 1));
  expect(text()).toContain('A note you wrote could not be saved yet. It goes with the book.');
  await act(async () => button('Copy note')!.click());
  expect(writeText).toHaveBeenCalledWith('Only here');
  noteEditor.discard();
});
