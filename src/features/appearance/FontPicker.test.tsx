// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const FONTS = Array.from({ length: 300 }, (_, i) => ({
  family: `Font ${String(i).padStart(3, '0')}`,
  localizedFamilies: [],
  cjk: false,
  weights: [400],
}));
const fonts = vi.hoisted(() => ({ use: vi.fn() }));
vi.mock('../../state/settingsStore', () => ({ useFonts: fonts.use }));
vi.mock('../../ui/kit', async () => ({
  Popover: (await import('../../ui/Popover')).Popover,
  Button: (await import('../../ui/Button')).Button,
}));
import { FontPicker } from './FontPicker';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const onChange = vi.fn();
const render = (value: string) =>
  act(async () =>
    root.render(<FontPicker label="Latin font" value={value} onChange={onChange} />),
  );
beforeEach(() => {
  onChange.mockReset();
  fonts.use.mockReturnValue({ fonts: FONTS, failed: false, retry: vi.fn() });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const toggle = () => act(async () => host.querySelector('button')!.click());
const list = () => document.querySelector<HTMLElement>('[role="listbox"]')!;
const search = () => document.querySelector<HTMLInputElement>('[role="combobox"]')!;
const activeRow = () =>
  document.getElementById(search().getAttribute('aria-activedescendant') ?? '')?.textContent;
const press = (key: string) =>
  act(
    async () =>
      void search().dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      ),
  );

it('opens on the font in use, also after the list was scrolled away and closed', async () => {
  await render('Font 250');
  await toggle();
  expect(activeRow()).toBe('Font 250');
  expect(list().scrollTop).toBeGreaterThan(7000);
  await act(async () => {
    list().scrollTop = 0;
    list().dispatchEvent(new Event('scroll'));
  });
  await toggle();
  await toggle();
  expect(activeRow()).toBe('Font 250');
  expect(list().scrollTop).toBeGreaterThan(7000);
});

it('moves with the arrow keys and picks with Enter, focus staying in the search', async () => {
  await render('Font 010');
  await toggle();
  await press('ArrowDown');
  await press('ArrowDown');
  expect(activeRow()).toBe('Font 012');
  await press('End');
  expect(activeRow()).toBe('Font 299');
  await press('Home');
  await press('ArrowUp'); // no wrap past the top
  expect(activeRow()).toBe('Font 000');
  await press('PageDown');
  await press('Enter');
  expect(onChange).toHaveBeenCalledExactlyOnceWith('Font 007');
});

it('Enter picks the first match of a search', async () => {
  await render('Font 010');
  await toggle();
  await act(async () => {
    const input = search();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '29');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(activeRow()).toBe('Font 029');
  await press('Enter');
  expect(onChange).toHaveBeenCalledWith('Font 029');
});

it('says when the fonts cannot be read, and retries', async () => {
  const retry = vi.fn();
  fonts.use.mockReturnValue({ fonts: null, failed: true, retry });
  await render('Sitka Text');
  await toggle();
  expect(document.body.textContent).toContain('could not be read');
  const again = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!;
  await act(async () => again.click());
  expect(retry).toHaveBeenCalledOnce();
});
