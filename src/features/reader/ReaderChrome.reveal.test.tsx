// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReaderChrome } from './ReaderChrome';

vi.mock('../../ui/TitleBar', () => ({
  TitleBar: ({ actions }: { actions: ReactNode }) => (
    <div>
      <button type="button">Contents</button>
      {actions}
    </div>
  ),
}));
vi.mock('../../ui/Popover', () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

let root: Root, container: HTMLElement;
const text = () => container.querySelector<HTMLElement>('#text')!;
const visible = () => container.querySelector<HTMLElement>('[data-visible]')!.dataset.visible;
const home = () => text();
const render = (pinned: boolean) =>
  act(async () =>
    root.render(
      <ReaderChrome
        pinned={pinned}
        focusHome={home}
        footer={<button type="button">Percent</button>}
      >
        <div id="text" tabIndex={-1}>
          <iframe title="section" />
          <a id="link" href="#x">
            link
          </a>
        </div>
      </ReaderChrome>,
    ),
  );
const tab = (init: KeyboardEventInit = {}) =>
  act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, ...init }),
    );
  });

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await render(false);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it('Tab from the text reaches the hidden toolbar and keeps it there while it has the focus', async () => {
  text().focus();
  expect(visible()).toBe('false');
  await tab();
  expect(document.activeElement?.textContent).toBe('Contents');
  expect(visible()).toBe('true');
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(visible()).toBe('true');
});

it('Tab from the text goes to an open panel that asks for it, before the toolbar', async () => {
  const panel = document.createElement('aside');
  panel.innerHTML = '<button disabled>Off</button><button>Close</button>';
  container.querySelector('main')!.append(panel);
  panel.dataset.tabFirst = 'true';
  text().focus();
  await tab();
  expect(document.activeElement?.textContent).toBe('Close');
  delete panel.dataset.tabFirst;
  text().focus();
  await tab();
  expect(document.activeElement?.textContent).toBe('Contents');
  panel.remove();
});

it('Tab from a link in the text shows the bars but leaves the order to the browser', async () => {
  const link = container.querySelector<HTMLElement>('#link')!;
  link.focus();
  await tab();
  expect(visible()).toBe('true');
  expect(document.activeElement).toBe(link);
});

it('hiding a pinned toolbar that has the focus gives the text the keyboard', async () => {
  await render(true);
  container.querySelector('button')!.focus();
  await render(false);
  expect(document.activeElement).toBe(text());
  expect(visible()).toBe('false');
});

it('the bottom edge reveals the bars, over the book as well, but not while text is being selected', async () => {
  const doc = container.querySelector('iframe')!.contentDocument!;
  const move = (y: number, buttons: number) =>
    act(
      async () => void doc.dispatchEvent(new PointerEvent('pointermove', { clientY: y, buttons })),
    );
  await act(async () => container.querySelector('iframe')!.dispatchEvent(new Event('load')));
  await move(window.innerHeight - 5, 1);
  expect(visible()).toBe('false');
  await move(window.innerHeight - 60, 0);
  expect(visible()).toBe('false');
  await move(window.innerHeight - 5, 0);
  expect(visible()).toBe('true');
});
