// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { NoteCard } from './NoteCard';
import { noteEditor } from './noteEditor';
import { noteRow } from './testRows';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const root = createRoot(document.body.appendChild(document.createElement('div')));
const line = (top: number) => ({ left: 300, top, right: 600, bottom: top + 24 });
const card = () => document.querySelector('aside')!;
afterEach(async () => {
  noteEditor.discard();
  await act(async () => root.render(null));
  vi.useRealTimers();
});

it('goes where its passage is after the text was laid out anew, with what was typed', async () => {
  vi.useFakeTimers();
  let at = line(100);
  const show = (layout: number) =>
    act(async () =>
      root.render(createElement(NoteCard, { focusHome: () => null, lines: () => [at], layout })),
    );
  await noteEditor.open({ row: noteRow('1') }, [at]);
  await show(1);
  expect(card().style.top).toBe('134px');
  act(() => noteEditor.edit({ text: 'typed' }));
  at = line(200);
  await show(2);
  await act(async () => void vi.advanceTimersByTime(400));
  expect(card().style.top).toBe('234px');
  expect(document.querySelector('textarea')!.value).toBe('typed');
  at = line(300);
  window.dispatchEvent(new Event('resize'));
  await act(async () => void vi.advanceTimersByTime(400));
  expect(card().style.top).not.toBe('234px');
});
it('is not shown with another book', async () => {
  await noteEditor.open({ row: noteRow('1') });
  await act(async () =>
    root.render(createElement(NoteCard, { bookId: 'other', focusHome: () => null })),
  );
  expect(document.querySelector('aside')).toBeNull();
});
