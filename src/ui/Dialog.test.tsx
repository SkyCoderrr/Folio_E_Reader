// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { overlays } from '../state/overlayStore';
import { Dialog } from './Dialog';

let root: Root;
const onOpenChange = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  onOpenChange.mockReset();
});

async function open(dirty?: boolean | 'ask') {
  await act(async () =>
    root.render(
      <Dialog open onOpenChange={onOpenChange} title="Name" actions={null} dirty={dirty}>
        <input />
      </Dialog>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  document.querySelector('input')!.focus();
}
const backdrop = () => document.querySelector<HTMLElement>('[class*="backdrop"]')!;
async function press(button = 0) {
  let kept = false;
  await act(async () => {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', ...(button ? [] : ['click'])]) {
      const Event = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      const e = new Event(type, { bubbles: true, cancelable: true, button, detail: 1 });
      backdrop().dispatchEvent(e);
      if (type === 'mousedown') kept = e.defaultPrevented;
      await new Promise((r) => setTimeout(r, 5)); // as between real events
    }
  });
  return kept;
}
const escape = () =>
  act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });
const discard = () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Discard');

it('a press beside it closes it, unless something was typed', async () => {
  await open(false);
  await press();
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  await open(true);
  await press();
  expect(onOpenChange).toHaveBeenCalledOnce();
});

it('a press beside it never takes the focus away, whatever the button', async () => {
  await open();
  for (const button of [2, 1]) expect(await press(button)).toBe(true); // the browser moves it otherwise
  expect(onOpenChange).not.toHaveBeenCalled();
});

it('Escape closes it even when something was typed; real work is asked about first', async () => {
  await open(true);
  await escape();
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  onOpenChange.mockReset();
  await open('ask');
  await escape();
  await escape();
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Discard changes?');
  await act(async () => discard()!.click());
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

const type = (text: string) =>
  act(async () => {
    const input = document.querySelector('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

it('typing on takes the question away', async () => {
  await open('ask');
  await escape();
  expect(discard()).toBeDefined();
  await type('x');
  expect(discard()).toBeUndefined();
});

it('real work in it is unsaved, and something else with every change', async () => {
  await open(true);
  expect(overlays.unsaved()).toBe(false);
  await open('ask');
  const before = overlays.unsaved();
  expect(before).toBeTruthy();
  await open('ask'); // drawn again
  expect(overlays.unsaved()).toBe(before);
  await type('x');
  expect(overlays.unsaved()).not.toBe(before);
  await act(async () => root.render(null));
  expect(overlays.unsaved()).toBe(false);
});
