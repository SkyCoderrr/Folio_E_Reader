// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { BUILTIN_PRESETS } from '../../engine/style/readingStyle';
import { ReaderChrome } from './ReaderChrome';
import { themeTokens } from '../../ui/themeTokens';

vi.mock('../../ui/TitleBar', () => ({ TitleBar: ({ actions }: { actions: ReactNode }) => <div>{actions}</div> }));
const themed = (id: string) => {
  const { background, text, accent } = BUILTIN_PRESETS.find((p) => p.id === `builtin.${id}`)!.style.colors;
  return { theme: { background, text, accent }, tokens: Object.entries(themeTokens(background, text, accent)!) };
};

it('the theme of the open book reaches the whole document, live, and leaves with the book', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const html = document.documentElement;
  const show = (theme: ReturnType<typeof themed>['theme']) =>
    act(async () => root.render(<ReaderChrome theme={theme}>Book</ReaderChrome>));
  for (const id of ['sepia', 'night', 'light']) {
    const { theme, tokens } = themed(id);
    await show(theme);
    // On <html>, where the portals of menus, dialogs, tooltips and toasts inherit them.
    for (const [k, v] of tokens) expect(html.style.getPropertyValue(k), `${id} ${k}`).toBe(v);
    expect(container.querySelector('[style*="--"]')).toBeNull(); // no second set further down
  }
  await act(async () => root.unmount());
  expect(html.style.length).toBe(0);
  expect(html.hasAttribute('data-theme-switching')).toBe(false);
  container.remove();
});

it('a switch stops transitions while the colours change, so nothing fades over from the old theme', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement('div'));
  const html = document.documentElement;
  const during: boolean[] = [];
  const set = vi.spyOn(html.style, 'setProperty').mockImplementation(() => {
    during.push(html.hasAttribute('data-theme-switching'));
  });
  await act(async () => root.render(<ReaderChrome theme={themed('sepia').theme}>Book</ReaderChrome>));
  expect(during.length).toBeGreaterThan(30);
  expect(during.every(Boolean)).toBe(true);
  expect(html.hasAttribute('data-theme-switching')).toBe(false);
  set.mockRestore();
  await act(async () => root.unmount());
});
