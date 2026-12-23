// @vitest-environment jsdom
import { act } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(async (): Promise<unknown> => null),
  handlers: new Map<string, (payload: unknown) => void>(),
}));
vi.mock('../ipc/commands', () => ({ invoke: ipc.invoke, isAppError: () => false }));
vi.mock('../ipc/events', () => ({
  listen: vi.fn(async (name: string, handler: (payload: unknown) => void) => {
    ipc.handlers.set(name, handler);
    return () => undefined;
  }),
}));

import { useDoubleClick } from '../app/useDoubleClick';
import { TitleBar } from './TitleBar';

it('t41u: a press inside a portalled menu does not start a window drag; the bar itself still drags', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  const portalHost = document.createElement('div');
  document.body.append(container, portalHost);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <TitleBar
        title="Book"
        showCaptionButtons={false}
        actions={createPortal(<div role="menuitem">Settings</div>, portalHost)}
      />,
    ),
  );
  ipc.invoke.mockClear();
  const down = (el: Element) =>
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, detail: 1 }));
  down(portalHost.querySelector('[role="menuitem"]')!);
  expect(ipc.invoke).not.toHaveBeenCalledWith('window_start_drag', {});
  down(container.querySelector('header')!);
  expect(ipc.invoke).toHaveBeenCalledWith('window_start_drag', {});
  await act(async () => root.unmount());
});

it('#1: caption buttons observe resizes once, not on every render (Rust still gets every re-report)', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let observers = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor() {
        observers++;
      }
      observe() {}
      disconnect() {}
    },
  );
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  for (const title of ['A', 'B', 'C', 'D']) await act(async () => root.render(<TitleBar title={title} />));
  expect(observers).toBe(1);
  ipc.invoke.mockClear();
  await act(async () => void window.dispatchEvent(new Event('resize')));
  expect((ipc.invoke.mock.calls as unknown[][]).some(([command]) => command === 'window_set_caption_rects')).toBe(true);
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('a mouse click that reaches a caption button always acts, even after the native overlay was active', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<TitleBar title="Book" />));
  // Give the buttons real geometry, so a non-null report succeeds and the overlay is "active".
  container.querySelectorAll('button').forEach((b, i) => {
    b.getBoundingClientRect = () => new DOMRect(100 + i * 46, 0, 46, 40);
  });
  await act(async () => void window.dispatchEvent(new Event('resize')));
  for (const [label, command] of [
    ['Minimize', 'window_minimize'],
    ['Maximize', 'window_toggle_maximize'],
  ]) {
    ipc.invoke.mockClear();
    const button = container.querySelector(`[aria-label="${label}"]`)!;
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(ipc.invoke).toHaveBeenCalledWith(command, {});
  }
  await act(async () => root.unmount());
});

it('restoring a minimized window reports the caption rects again (the page does not resize then)', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<TitleBar title="Book" />));
  const state = { maximized: false, minimized: true, fullscreen: false, focused: false, visible: true, scaleFactor: 1 };
  await act(async () => ipc.handlers.get('window://state-changed')!(state));
  ipc.invoke.mockClear();
  await act(async () => ipc.handlers.get('window://state-changed')!({ ...state, minimized: false }));
  expect((ipc.invoke.mock.calls as unknown[][]).some(([command]) => command === 'window_set_caption_rects')).toBe(true);
  await act(async () => root.unmount());
});

it('maximizes on a double click only when both presses were on the empty part of this bar', async () => {
  const Bar = ({ id }: { id: string }) => {
    useDoubleClick();
    return <TitleBar key={id} title="Book" leading={<button id="go">Settings</button>} />;
  };
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const show = (key: string) =>
    act(async () => root.render(<Bar id={key} />));
  const press = (at: Element, detail: number) =>
    act(async () => void at.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail })));
  const maximized = () =>
    (ipc.invoke.mock.calls as unknown[][]).filter(([command]) => command === 'window_toggle_maximize').length;
  await show('a');
  ipc.invoke.mockClear();
  const bar = () => container.querySelector('header')!;
  // The first press opened another screen, whose bar is under the second.
  await press(container.querySelector('#go')!, 1);
  await press(bar(), 2);
  await press(container.querySelector('#go')!, 1);
  await show('b');
  await press(bar(), 2);
  expect(maximized()).toBe(0);
  await press(bar(), 1);
  await press(bar(), 2);
  expect(maximized()).toBe(1);
  await act(async () => root.unmount());
});
