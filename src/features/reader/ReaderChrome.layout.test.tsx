// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReaderChrome } from './ReaderChrome';

vi.mock('../../ui/TitleBar', () => ({
  TitleBar: ({ actions }: { actions: ReactNode }) => <div>{actions}</div>,
}));
vi.mock('../../ui/Popover', () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
it('offers Scroll/Paged and labels the effective narrow-window fallback without changing the preference', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const flow = vi.fn(),
    pages = vi.fn();
  const render = (effective: 1 | 2, pagesPerView: 1 | 2 = 2) =>
    root.render(
      <ReaderChrome
        layout={{
          pagesPerView,
          effectivePagesPerView: effective,
          flow: 'scroll',
          onFlowChange: flow,
          onPagesPerViewChange: pages,
        }}
      >
        <div>Book</div>
      </ReaderChrome>,
    );
  try {
    await act(async () => render(1));
    const buttons = () => [...container.querySelectorAll('button')];
    expect(
      buttons()
        .find((b) => b.textContent === 'Two pages (window too narrow)')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
    const option = (label: string) => buttons().find((b) => b.textContent === label)!;
    const why = () => {
      const group = option('Paged').closest('[role="group"]')!;
      return document.getElementById(group.getAttribute('aria-describedby')!)?.textContent;
    };
    // Two pages always turn: there is nothing to choose, and the reason is on screen.
    await act(async () => option('Scroll').click());
    expect(flow).not.toHaveBeenCalled();
    expect(option('Scroll').hasAttribute('disabled')).toBe(true);
    expect(option('Paged').getAttribute('aria-pressed')).toBe('true');
    // One page is shown here: the reason must not speak of two that nobody sees.
    expect(why()).toMatch(/^With two pages chosen.* one at a time while the window is narrow.*margins/);
    await act(async () => render(2));
    expect(why()).toMatch(/^Two pages always turn like a book.*margins/);
    await act(async () => render(1, 1));
    expect(why()).not.toMatch(/margins|book/);
    await act(async () => option('Paged').click());
    expect(flow).toHaveBeenCalledWith('paged');
    expect(pages).not.toHaveBeenCalled();
    await act(async () => render(1));
    await act(async () =>
      buttons()
        .find((b) => b.textContent === 'One page')!
        .click(),
    );
    expect(pages).toHaveBeenCalledWith(1);
    await act(async () => render(2));
    expect(container.textContent).not.toContain('window too narrow');
    expect(
      buttons()
        .find((b) => b.textContent === 'Two pages')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
