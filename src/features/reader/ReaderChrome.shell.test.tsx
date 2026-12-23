// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { BUILTIN_PRESETS } from '../../engine/style/readingStyle';
import { useFocusHome } from '../../ui/focusHome';
import { ReaderChrome } from './ReaderChrome';
import { themeTokens } from '../../ui/themeTokens';

vi.mock('../../ui/TitleBar', () => ({ TitleBar: ({ actions }: { actions: ReactNode }) => <div>{actions}</div> }));
vi.mock('../../ui/Popover', () => ({
  Popover: ({
    children,
    onOpenChange,
    trigger,
  }: {
    children: ReactNode;
    onOpenChange?: (o: boolean) => void;
    trigger: ReactNode;
  }) => {
    const focusHome = useFocusHome();
    return (
    <div>
      <button type="button" data-testid="open" onClick={() => onOpenChange?.(true)} />
      <button
        type="button"
        data-testid="close"
        onClick={() => {
          onOpenChange?.(false);
          focusHome?.()?.focus(); // Base UI finalFocus on a pointer close (ui/closeFocus)
        }}
      />
      {trigger}
      {children}
    </div>
    );
  },
}));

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

it('closing the Layout menu hands focus to the text (focusHome) and the chrome hides again', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const text = document.createElement('div');
  text.tabIndex = -1;
  document.body.append(text);
  await act(async () =>
    root.render(
      <ReaderChrome
        autoHideDelayMs={100}
        layout={{ pagesPerView: 1, onPagesPerViewChange: () => undefined }}
        focusHome={() => text}
      >
        <div>Book</div>
      </ReaderChrome>,
    ),
  );
  const chrome = () => container.querySelector('[data-visible]') as HTMLElement;
  const trigger = container.querySelector('button[aria-label="Layout"]') as HTMLButtonElement;
  await act(async () => (container.querySelector('[data-testid="open"]') as HTMLElement).click());
  await act(async () => trigger.focus());
  expect(chrome().dataset.visible).toBe('true');
  await act(async () => (container.querySelector('[data-testid="close"]') as HTMLElement).click());
  expect(document.activeElement).toBe(text);
  await act(async () => void vi.advanceTimersByTime(300));
  expect(chrome().dataset.visible).toBe('false');
  vi.useRealTimers();
  root.unmount();
  text.remove();
});
