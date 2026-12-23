// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { addScreen } from '../../ui/focusHome';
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
let leave: () => void;
const render = (pinned: boolean) =>
  act(async () =>
    root.render(
      <ReaderChrome
        pinned={pinned}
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
  leave = addScreen({ home: text, reading: true });
  await render(false);
});
afterEach(async () => {
  await act(async () => root.unmount());
  leave();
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

it('Tab goes on from the footer through the links on the page shown, and back; those out of sight are passed over', async () => {
  const frame = container.querySelector('iframe')!;
  const book = frame.contentDocument!;
  book.body.innerHTML = '<a href="#1">above</a><a href="#2">one</a><a href="#3">two</a><a href="#4">below</a>';
  const box = (top: number) => ({ left: 0, right: 100, top, bottom: top + 20, width: 100, height: 20 }) as DOMRect;
  text().getBoundingClientRect = () => ({ ...box(0), bottom: 500 });
  book.querySelectorAll('a').forEach((a, i) => {
    a.getBoundingClientRect = () => box([-300, 100, 200, 900][i]!);
    a.getClientRects = () => [a.getBoundingClientRect()] as unknown as DOMRectList;
    // jsdom has no :focus-visible of its own for this.
    a.matches = (() => book.activeElement === a) as unknown as typeof a.matches;
  });
  const at = () => (document.activeElement === frame ? book.activeElement : document.activeElement)?.textContent;
  const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Percent')!;
  button.focus();
  await tab();
  expect(at()).toBe('one');
  await tab();
  expect(at()).toBe('two');
  await tab({ shiftKey: true });
  expect(at()).toBe('one');
  await tab({ shiftKey: true });
  expect(at()).toBe('Percent');
  await tab();
  await tab();
  await tab(); // after the last one: what follows the text
  expect(at()).toBe('Contents');
  text().focus();
  await tab({ shiftKey: true });
  expect(at()).toBe('two');
});

it('a toolbar that is no longer pinned stays while it has the focus', async () => {
  await render(true);
  const button = container.querySelector('button')!;
  button.focus();
  await render(false);
  expect(document.activeElement).toBe(button);
  expect(visible()).toBe('true');
});

it.each([[5, 60], [window.innerHeight - 5, window.innerHeight - 60]])('the edge at %i px reveals the bars, over the book as well, but not while text is being selected', async (edge, inside) => {
  const doc = container.querySelector('iframe')!.contentDocument!;
  const move = (y: number, buttons: number) =>
    act(
      async () => void doc.dispatchEvent(new PointerEvent('pointermove', { clientY: y, buttons })),
    );
  await act(async () => container.querySelector('iframe')!.dispatchEvent(new Event('load')));
  await move(edge, 1);
  expect(visible()).toBe('false');
  await move(inside, 0);
  expect(visible()).toBe('false');
  await move(edge, 0);
  expect(visible()).toBe('true');
});
