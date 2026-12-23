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
const show = (hidden = false) =>
  act(async () =>
    root.render(
      <Tooltip label="Search" shortcut="Ctrl+F" hidden={hidden}>
        <button />
      </Tooltip>,
    ),
  );
const button = () => document.querySelector('button')!;
const isOpen = () => document.querySelector<HTMLElement>('[role="tooltip"]')!.dataset.open === 'true';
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

it('stays away while the menu of its control is open', async () => {
  await show(true);
  await point();
  await wait();
  expect(isOpen()).toBe(false);
});
