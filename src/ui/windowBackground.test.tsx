// @vitest-environment jsdom
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { themeTokens } from './themeTokens';
import type { ReadingColors } from './useThemeTokens';

const invoke = vi.hoisted(() => vi.fn<(command: string, args: unknown) => Promise<unknown>>());
vi.mock('../ipc/commands', () => ({ invoke }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHELL = '#111214';
const DARK = { background: '#17181B', text: '#D6D1C7', accent: '#D9A55B' };
const SEPIA = { background: '#F4ECD8', text: '#5B4636', accent: '#A0522D' };
const LIGHT = { background: '#FFFFFF', text: '#1A1A1A', accent: '#B5651D' };
const titleBar = (c: ReadingColors) => themeTokens(c.background, c.text, c.accent)!['--surface-0'];

let root: Root;
let style: HTMLStyleElement;
let Book: (props: { colors?: ReadingColors }) => null;
beforeEach(async () => {
  invoke.mockReset().mockResolvedValue(null);
  // The colour in the window belongs to the page, so each test loads the module anew.
  vi.resetModules();
  const { useThemeTokens } = await import('./useThemeTokens');
  Book = ({ colors }) => (useThemeTokens(colors), null);
  style = document.head.appendChild(document.createElement('style'));
  style.textContent = `:root { --surface-0: ${SHELL}; }`;
  root = createRoot(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  style.remove();
});

const show = (colors?: ReadingColors) =>
  act(async () => root.render(<StrictMode>{colors ? <Book colors={colors} /> : null}</StrictMode>));
const sent = () =>
  invoke.mock.calls.map(([command, args]) => {
    expect(command).toBe('window_set_background');
    return (args as { color: string }).color;
  });

it('gives the window the title bar colour of the open book, and the shell colour afterwards', async () => {
  await show();
  expect(sent()).toEqual([]);
  await show(SEPIA);
  await show(LIGHT); // straight from one to the other: the shell colour is never sent between them
  await show();
  expect(sent()).toEqual([titleBar(SEPIA), titleBar(LIGHT), SHELL]);
  sent().forEach((color) => expect(color).toMatch(/^#[0-9a-f]{6}$/i));
});

it('says nothing when the colour stays: the Dark theme, a new accent, unusable colours', async () => {
  expect(titleBar(DARK)).toBe(SHELL);
  await show(DARK);
  await show({ ...DARK, background: 'red' });
  await show();
  expect(sent()).toEqual([]);
  await show(SEPIA);
  await show({ ...SEPIA, accent: '#336699' });
  expect(sent()).toEqual([titleBar(SEPIA)]);
});

it('sends one colour at a time and skips those that are out of date by then', async () => {
  let finish = () => {};
  invoke.mockReturnValueOnce(new Promise((resolve) => (finish = () => resolve(null))));
  await show(SEPIA);
  await show(DARK);
  await show(LIGHT);
  expect(sent()).toEqual([titleBar(SEPIA)]);
  await act(async () => finish());
  expect(sent()).toEqual([titleBar(SEPIA), titleBar(LIGHT)]);
});

it('ignores a failure and still sends the next colour', async () => {
  invoke.mockRejectedValueOnce({ code: 'WINDOW_OP_FAILED', message: 'x' });
  await show(SEPIA);
  expect(sent()).toEqual([titleBar(SEPIA)]);
  await show(LIGHT);
  expect(sent()).toEqual([titleBar(SEPIA), titleBar(LIGHT)]);
});
