// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast }));

import { overlays } from '../state/overlayStore';
import { useSettings } from '../state/settingsStore';
import { dropToast, onUndoKey, undoToast, type UndoToastOptions } from './undoToast';

type Shown = { id: string; duration?: number; action: { label: string; onClick(): void }; onAutoClose(): void };
const shown = (n = -1) => (toast.mock.calls as [string, Shown][]).at(n)![1];
const show = (about: string, options: UndoToastOptions = {}) => {
  const undo = vi.fn();
  undoToast(about, about, { undo, ...options });
  return undo;
};
const press = (init: KeyboardEventInit = {}, at: EventTarget = document.body) => {
  const e = new KeyboardEvent('keydown', {
    key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true, ...init,
  });
  at.dispatchEvent(e);
  return e.defaultPrevented;
};
const frame = () => new Promise((done) => requestAnimationFrame(done));

beforeEach(() => window.addEventListener('keydown', onUndoKey));
afterEach(() => {
  window.removeEventListener('keydown', onUndoKey);
  ['a', 'b'].forEach(dropToast);
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

it('stays ten seconds, and a newer message about the same thing takes the place of the older', () => {
  show('a');
  expect(shown().duration).toBe(10_000);
  const first = shown().id;
  show('b');
  expect(toast.dismiss).not.toHaveBeenCalled();
  show('a');
  expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(first);
  expect(shown().id).not.toBe(first); // else it would stay behind the other one
});

it('Ctrl+Z runs the newest that is still shown, each once', () => {
  const [a, b] = [show('a'), show('b')];
  expect(press()).toBe(true);
  expect([a, b].map((undo) => undo.mock.calls.length)).toEqual([0, 1]);
  expect(press()).toBe(true);
  expect(a).toHaveBeenCalledOnce();
  expect(press()).toBe(false);
  const late = show('a');
  shown().onAutoClose();
  expect(press()).toBe(false);
  expect(late).not.toHaveBeenCalled();
});

it('a second click on the button does nothing more', () => {
  const undo = show('a');
  shown().action.onClick();
  shown().action.onClick();
  expect(undo).toHaveBeenCalledOnce();
});

it('Ctrl+Z skips a message that has nothing to take back', () => {
  const undo = show('a');
  const other = vi.fn();
  undoToast('b', 'b', { action: { label: 'Show', onClick: other } });
  press();
  expect(undo).toHaveBeenCalledOnce();
  expect(other).not.toHaveBeenCalled();
});

it('leaves Ctrl+Z to a field, to what covers the screen, and to a shortcut of the reader’s own', () => {
  const undo = show('a');
  const field = document.body.appendChild(document.createElement('input'));
  expect(press({}, field)).toBe(false);
  overlays.open({ id: 'dialog', kind: 'modal' });
  expect(press()).toBe(false);
  overlays.close('dialog');
  const before = useSettings.getState().settings;
  useSettings.setState({ settings: { ...before, keybindings: { 'toc.toggle': ['Ctrl+Z'] } } });
  expect(press()).toBe(false);
  useSettings.setState({ settings: before });
  expect(press({ shiftKey: true })).toBe(false);
  expect(undo).not.toHaveBeenCalled();
  expect(press({ key: 'я' })).toBe(true); // the same key on another layout
  expect(undo).toHaveBeenCalledOnce();
});

it('the focus goes to what came back, else it stays; it never leaves the text', async () => {
  document.body.innerHTML =
    '<div data-reading-surface tabindex="-1"></div><button id="here"></button><button data-row="1"></button>';
  const [text, here, row] = [...document.body.children] as HTMLElement[];
  here!.focus();
  show('a', { undo: () => '[data-row="1"]' });
  press();
  await frame();
  await vi.waitFor(() => expect(document.activeElement).toBe(row));
  here!.focus();
  show('a', { undo: () => '[data-row="2"]' });
  press();
  await frame();
  await frame();
  expect(document.activeElement).toBe(here);
  text!.focus();
  show('a', { undo: () => '[data-row="1"]' });
  press();
  await frame();
  await frame();
  expect(document.activeElement).toBe(text);
});
