// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NoteList } from './NoteList';
import { noteRow } from './testRows';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const root = createRoot(document.body.appendChild(document.createElement('div')));
const LONG = 'long '.repeat(50);
const height = (el: Element) => (el.closest('[data-whole]') || el.textContent !== LONG ? 20 : 200);
beforeEach(() => {
  // jsdom lays nothing out: a long text is higher than its four lines, until all of it is shown.
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    return height(this);
  });
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(20);
});
afterEach(() => {
  act(() => root.render(null));
  vi.restoreAllMocks();
});
const more = () => [...document.querySelectorAll<HTMLElement>('[aria-expanded]')];
const key = (el: Element, name: string) =>
  act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  });

it('shows all of a passage or note that is cut off, with a button or with Right', async () => {
  const rows = [noteRow('1', { note: LONG }), noteRow('2', { note: 'short' })];
  const none = vi.fn();
  await act(async () =>
    root.render(
      createElement(NoteList, {
        groups: [{ key: 'a', title: 'A', rows }],
        of: '',
        current: null,
        onOpen: none,
        onEdit: none,
        onRemove: none,
      }),
    ),
  );
  expect(more().map((b) => b.textContent)).toEqual(['Show more']);
  await act(async () => more()[0]!.click());
  expect(more()[0]!.textContent).toBe('Show less');
  expect(document.querySelectorAll('li[data-whole]')).toHaveLength(1);
  const [first, second] = document.querySelectorAll('[data-row]');
  await key(first!, 'ArrowLeft');
  expect(document.querySelectorAll('li[data-whole]')).toHaveLength(0);
  await key(first!, 'ArrowRight');
  expect(document.querySelectorAll('li[data-whole]')).toHaveLength(1);
  await key(second!, 'ArrowRight');
  expect(document.querySelectorAll('li[data-whole]')).toHaveLength(1);
  expect(none).not.toHaveBeenCalled();
});
