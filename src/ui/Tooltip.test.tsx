// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { overlays } from '../state/overlayStore';
import { Tooltip } from './Tooltip';

let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});
const show = () =>
  act(async () =>
    root.render(
      <Tooltip label="Search" shortcut="Ctrl+F">
        <button />
      </Tooltip>,
    ),
  );
const button = () => document.querySelector('button')!;
const tip = () => document.querySelector<HTMLElement>('[role="tooltip"]');
const isOpen = () => tip() !== null;
const wait = () => act(async () => vi.advanceTimersByTime(600));
const point = () =>
  act(async () => {
    button().dispatchEvent(new PointerEvent('pointerout', { bubbles: true }));
    button().dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
  });
const send = (e: Event, at: EventTarget = document.body) => act(async () => void at.dispatchEvent(e));
const key = (name: string) => send(new KeyboardEvent('keydown', { key: name, bubbles: true }));

it('comes with a resting pointer and goes with whatever the reader does next', async () => {
  await show();
  const next: (() => Promise<unknown>)[] = [
    () => key('x'),
    () => send(new PointerEvent('pointerdown', { bubbles: true })),
    () => send(new Event('wheel', { bubbles: true })),
    () => send(new Event('scroll'), document),
    () => act(async () => void overlays.open({ id: 'panel', kind: 'panel' })),
  ];
  for (const act of next) {
    await point();
    await wait();
    expect(isOpen()).toBe(true);
    await act();
    expect(isOpen()).toBe(false);
  }
  await act(async () => overlays.close('panel'));
});

it('comes with Tab, not with a focus that the app gives back', async () => {
  await show();
  await key('Tab');
  await act(async () => button().focus());
  await wait();
  expect(isOpen()).toBe(true);
  await key('Escape');
  await act(async () => button().blur());
  await act(async () => button().focus());
  await wait();
  expect(isOpen()).toBe(false);
});

it('stays away from a menu or popover that its control is not in, whatever lies under that', async () => {
  await show();
  const opens = (id: string, kind: 'modal' | 'popover' | 'panel', has: boolean) =>
    act(async () => overlays.open({ id, kind, close: () => {}, holds: (el) => has && el.contains(button()) }));
  const comes = async () => {
    await point();
    await wait();
    return isOpen();
  };
  await opens('appearance', 'panel', false);
  expect(await comes()).toBe(true);
  await opens('a menu', 'modal', false);
  expect(await comes()).toBe(false);
  await opens('the popover it is in', 'popover', true);
  expect(await comes()).toBe(true);
  await act(async () => ['appearance', 'a menu', 'the popover it is in'].forEach((id) => overlays.close(id)));
});

it('says nothing without a label and a shortcut', async () => {
  await act(async () => root.render(<Tooltip label={null}><button /></Tooltip>));
  await point();
  await wait();
  expect(isOpen()).toBe(false);
});

it.each([
  ['under the control', { left: 400, top: 100 }, false, { left: '370px', top: '132px' }],
  ['whole at the left edge', { left: 4, top: 100 }, false, { left: '8px', top: '132px' }],
  ['whole at the right edge', { left: 980, top: 100 }, false, { left: '892px', top: '132px' }],
  ['over a control at the lower edge', { left: 400, top: 740 }, false, { left: '370px', top: '708px' }],
  ['over the control where that is asked for', { left: 400, top: 100 }, true, { left: '370px', top: '68px' }],
  ['but never over the top of the window', { left: 400, top: 10 }, true, { left: '370px', top: '42px' }],
])('it stands on the page itself, %s', async (_, at, above, expected) => {
  vi.stubGlobal('innerWidth', 1024);
  vi.stubGlobal('innerHeight', 768);
  const size = (name: 'offsetWidth' | 'offsetHeight', px: number) => vi.spyOn(HTMLElement.prototype, name, 'get').mockReturnValue(px);
  const mocked = [size('offsetWidth', 124), size('offsetHeight', 24)];
  await act(async () => root.render(<Tooltip label="Search" above={above}><button /></Tooltip>));
  button().getBoundingClientRect = () => new DOMRect(at.left, at.top, 64, 24);
  await point();
  await wait();
  expect(tip()!.parentElement).toBe(document.body); // no panel cuts it off
  expect(tip()!.style).toMatchObject(expected);
  mocked.forEach((m) => m.mockRestore());
  vi.unstubAllGlobals();
});
