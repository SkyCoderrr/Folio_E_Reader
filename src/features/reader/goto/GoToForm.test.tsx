// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TocItem } from '../../../engine/book/BookSource';
import { buildTocSpans } from '../../toc/tocModel';
import { GoToForm, type GoToPlaces } from './GoToForm';

let root: Root, container: HTMLElement;
const on = { go: vi.fn(), close: vi.fn(), entry: vi.fn(), bookmark: vi.fn(), search: vi.fn() };
const toc: TocItem[] = [
  { label: '序', href: '0' },
  ...Array.from({ length: 28 }, (_, i) => ({ label: `第${i + 1}章 花果山`, href: String(i + 1) })),
  { label: '附录', href: 'x' },
];
const places: GoToPlaces = {
  toc,
  spans: buildTocSpans(toc, {
    resolve: (href) => (href === 'x' ? null : Number(href)),
    weights: Array.from({ length: 29 }, () => 100),
    chapterKey: (s) => `s:${s}`,
  }),
  current: '5',
  entryAt: (p) => String(Math.min(28, Math.floor(p * 29))),
  measured: true,
  bookmarks: [
    { id: 'a', label: '第2章', excerpt: '石猴出世', progress: 0.1, createdAt: '' },
    { id: 'b', label: '第9章', excerpt: '龙宫', progress: 0.3, createdAt: '' },
  ],
  onEntry: on.entry,
  onBookmark: on.bookmark,
  onSearch: on.search,
};
const render = (extra: Partial<GoToPlaces> = {}) =>
  act(async () =>
    root.render(<GoToForm places={{ ...places, ...extra }} progress={0.184} onGo={on.go} onClose={on.close} />),
  );
const input = () => container.querySelector('input')!;
const chosen = () => container.querySelector('[role="option"][aria-selected="true"]')?.textContent;
const note = () => container.querySelector('[role="status"]')?.textContent;
const setValue = (value: string) =>
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
const type = (value: string) =>
  act(async () => {
    setValue(value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
const press = (key: string, extra: KeyboardEventInit = {}) =>
  act(async () => void input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra })));
const nothingWent = () => Object.values(on).forEach((fn) => expect(fn).not.toHaveBeenCalled());

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.values(on).forEach((fn) => fn.mockClear());
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it('opens at the page the reader is on: Enter stays there, the arrows lead to the chapters around it', async () => {
  await render();
  expect(input().value).toBe('18%');
  expect(chosen()).toBe('18%This page');
  await press('ArrowUp');
  expect(chosen()).toBe('6第5章 花果山17%');
  await press('ArrowDown');
  await press('Enter');
  expect(on.close).toHaveBeenCalledOnce();
  expect(on.go).not.toHaveBeenCalled(); // 18% is not quite where they are
  await press('ArrowDown');
  await press('Enter');
  expect(on.entry).toHaveBeenCalledExactlyOnceWith('6');
});

it('nothing moves while typing or looking through the results; Enter goes there, once', async () => {
  await render();
  await type('花果山');
  expect(note()).toBe('28 chapters');
  await press('ArrowDown');
  await press('PageDown');
  await press('End', { ctrlKey: true });
  expect(chosen()).toContain('第28章');
  await press('ArrowDown');
  await press('Home', { ctrlKey: true });
  await type('第12章');
  await act(async () =>
    void container.querySelector('[role="option"]')!.dispatchEvent(new Event('pointermove', { bubbles: true })),
  );
  nothingWent();
  await press('Enter');
  expect(on.entry).toHaveBeenCalledExactlyOnceWith('12');
  expect(on.close).toHaveBeenCalledOnce();
});

it('a click on a row goes there and leaves the cursor in the field', async () => {
  await render();
  await type('@');
  const rows = container.querySelectorAll('[role="option"]');
  expect(rows).toHaveLength(2);
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  rows[1]!.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  await act(async () => (rows[1] as HTMLElement).click());
  expect(on.bookmark).toHaveBeenCalledExactlyOnceWith('b');
});

it('an entry that leads nowhere says so instead of closing', async () => {
  await render();
  await type('附录');
  expect(container.querySelector('[role="option"]')!.getAttribute('aria-disabled')).toBe('true');
  expect(note()).toBe('This entry leads nowhere in the text.');
  await press('Enter');
  nothingWent();
});

it('offers to search the text when no title answers', async () => {
  await render();
  await type('石猴');
  expect(chosen()).toBe('Search the text for “石猴”');
  await press('Enter');
  expect(on.search).toHaveBeenCalledExactlyOnceWith('石猴');
});

it('leaves Enter and the arrows to an input method, and waits for its words', async () => {
  await render();
  const compose = (kind: string, data: string) =>
    act(async () => void input().dispatchEvent(new CompositionEvent(kind, { data, bubbles: true })));
  await compose('compositionstart', '');
  await compose('compositionupdate', 'fulu');
  await type('fulu');
  expect(chosen()).toBe('18%This page'); // no flash of "no chapter contains fulu"
  const outside = vi.fn();
  container.addEventListener('keydown', outside);
  await press('Enter', { isComposing: true });
  await press('Escape', { keyCode: 229 } as KeyboardEventInit);
  nothingWent();
  await type('附录');
  await compose('compositionend', '附录');
  expect(chosen()).toBe('附录');
});

it('waits for a syllable in Bopomofo as for one in pinyin', async () => {
  await render();
  const compose = (kind: string, data: string) =>
    act(async () => void input().dispatchEvent(new CompositionEvent(kind, { data, bubbles: true })));
  await compose('compositionstart', '');
  await compose('compositionupdate', 'ㄕㄢ');
  await type('ㄕㄢ');
  expect(chosen()).toBe('18%This page');
  await compose('compositionupdate', '山');
  await type('山');
  expect(note()).toBe('28 chapters');
});

it('offers no chapters and numbers in a book that has none', async () => {
  await render();
  expect(input().placeholder).toContain('#12');
  const hint = () => container.querySelector('[role="status"]')!.parentElement!.textContent;
  expect(hint()).toContain('#');
  await render({ toc: [], spans: [], current: null, entryAt: () => null });
  expect(input().placeholder).toBe('37% or @bookmark');
  expect(hint()).not.toContain('#');
  expect(hint()).toContain('@ bookmarks');
});

it('the row Enter goes to is there for a screen reader also when it is scrolled away', async () => {
  await render();
  await type('花果山');
  for (let i = 0; i < 20; i++) await press('ArrowDown');
  const list = container.querySelector<HTMLElement>('[role="listbox"]')!;
  const named = () => container.querySelector(`[id="${input().getAttribute('aria-activedescendant')}"]`);
  const scroll = (top: number) =>
    act(async () => {
      list.scrollTop = top;
      list.dispatchEvent(new Event('scroll'));
    });
  await scroll(0);
  expect(named()?.textContent).toContain('第21章');
  await press('Home', { ctrlKey: true });
  await scroll(27 * 32);
  expect(named()?.textContent).toContain('第1章');
});

it('a bookmark found by its chapter shows that chapter in a part of the row of its own', async () => {
  const excerpt = 'a long line of the page '.repeat(8);
  await render({ bookmarks: [{ id: 'a', label: '第383章 水帘洞', excerpt, progress: 0.1, createdAt: '' }] });
  await type('@第383章');
  const row = container.querySelector('[role="option"]')!;
  const chapter = [...row.querySelectorAll('span')].find((el) => el.textContent === '第383章 水帘洞')!;
  expect(chapter.className).toContain('chapter');
  expect(chapter.querySelector('mark')?.textContent).toBe('第383章');
  expect(row.querySelector('[title]')!.getAttribute('title')).toBe(`第383章 水帘洞\n${excerpt}`);
});

it('a bookmark on a heading names the chapter once', async () => {
  await render({ bookmarks: [{ id: 'a', label: '第一回 靈根', excerpt: '第一回　靈根 詩曰', progress: 0, createdAt: '' }] });
  await type('@靈根');
  expect(chosen()).toBe('第一回　靈根 詩曰0%');
  expect(container.querySelector('[role="option"] mark')?.textContent).toBe('靈根');
});

it('keeps its room whatever is typed, and shows no percentages that would still change', async () => {
  await render({ measured: false });
  const height = () => container.querySelector<HTMLElement>('[role="listbox"]')!.style.getPropertyValue('--list-h');
  expect(height()).toBe('256px');
  expect(chosen()).toBe('18%This page');
  await type('第3章');
  expect(chosen()).toBe('4第3章 花果山');
  expect(height()).toBe('256px');
  await type('#99');
  expect(container.querySelectorAll('[role="option"]')).toHaveLength(0);
  expect(input().getAttribute('aria-invalid')).toBe('true');
  expect(height()).toBe('256px');
});
