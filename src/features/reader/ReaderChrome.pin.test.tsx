// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReaderChrome } from './ReaderChrome';
import { shiftStyle } from './ReaderView';

vi.mock('../../ui/TitleBar', () => ({ TitleBar: ({ actions }: { actions: ReactNode }) => <div>{actions}</div> }));
vi.mock('../../ui/Popover', () => ({ Popover: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('./ReaderView', async () => ({ shiftStyle: (await vi.importActual<typeof import('./ReaderView')>('./ReaderView')).shiftStyle }));

it('RS-01.3: pinning shows, un-pinning hides at once (no linger) and edge reveal still works', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const chrome = () => container.querySelector('[data-visible]') as HTMLElement;
  const render = (pinned: boolean, menuOpen = false) =>
    root.render(<ReaderChrome pinned={pinned} menuOpen={menuOpen} autoHideDelayMs={0}><div>Book</div></ReaderChrome>);
  await act(async () => render(false));
  await act(async () => render(true));
  expect(chrome().dataset.visible).toBe('true');
  await act(async () => render(false));
  expect(chrome().dataset.visible).toBe('false');
  await act(async () => window.dispatchEvent(new PointerEvent('pointermove', { clientY: 5 })));
  expect(chrome().dataset.visible).toBe('true');
  await act(async () => document.documentElement.dispatchEvent(new PointerEvent('pointerleave')));
  // H changes what happens afterwards: an open panel holds the bars with or without the pin.
  await act(async () => render(false, true));
  await act(async () => render(true, true));
  await act(async () => render(false, true));
  expect(chrome().dataset.visible).toBe('true');
  await act(async () => render(false));
  await act(async () => new Promise((r) => setTimeout(r, 5)));
  expect(chrome().dataset.visible).toBe('false');
  root.unmount();
});

it('RS-10.1 / NAV-02.1: panels shift the text column wherever enough of it is left', () => {
  expect(shiftStyle(799, false, true)).toBeUndefined(); // a sheet over the lower half instead
  expect(shiftStyle(800, false, true)?.width).toBe('calc(100% - 0px - var(--panel-width))');
  expect(shiftStyle(1280, false, true)?.width).toBe('calc(100% - 0px - var(--panel-width))');
  expect(shiftStyle(1400, true, false)?.marginLeft).toBe('var(--sidebar-width)');
});
