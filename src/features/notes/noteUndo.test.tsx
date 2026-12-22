// @vitest-environment jsdom
/** The messages of Undo as Sonner really shows them, and takes them away. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Toaster } from '../../ui/Toaster';
import { noteStore, removeWithUndo } from './noteStore';
import { noteRow } from './testRows';

const { ipc } = vi.hoisted(() => ({
  ipc: { annotationAdd: vi.fn(), annotationRemove: vi.fn(), annotationsList: vi.fn() },
}));
vi.mock('../../ipc/commands', async (original) => ({ ...(await original<object>()), ...ipc }));

const row = noteRow('1', { note: 'Only copy' });
/** Longer than Sonner needs to take away a message that was clicked (200 ms). */
const LATER_MS = 400;
let root: Root;
const wait = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));
const shown = () =>
  [...document.querySelectorAll('[data-sonner-toast] [data-title]')].map((t) => t.textContent);
const click = async (selector: string) => {
  const buttons = document.querySelectorAll<HTMLElement>(`[data-sonner-toast] ${selector}`);
  expect(buttons).toHaveLength(1);
  await act(async () => buttons[0]!.click());
  await wait(LATER_MS);
};
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.resetAllMocks();
  noteStore.reset();
  ipc.annotationsList.mockResolvedValue({ annotations: [row], books: [] });
  ipc.annotationAdd.mockRejectedValue({ code: 'DB_ERROR', message: 'disk full' });
  await noteStore.list(null);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<Toaster />));
  await act(async () => removeWithUndo(row));
  await wait(50);
  await click('[data-action]'); // Undo
});
afterEach(async () => {
  toast.dismiss();
  await wait(LATER_MS);
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

it('offers another try for as long as Undo fails', async () => {
  const failed = ['Highlight and note could not be restored.'];
  expect(shown()).toEqual(failed);
  for (let i = 0; i < 2; i++) {
    await click('[data-action]');
    expect(shown()).toEqual(failed);
    expect(noteStore.undone()).toEqual(['1']);
  }
  ipc.annotationAdd.mockResolvedValue({ ...row, id: '9' });
  await click('[data-action]');
  expect(shown()).toEqual([]);
  expect(noteStore.get('1')).toMatchObject({ id: '9', note: 'Only copy' });
  expect(noteStore.undone()).toEqual([]);
});

it('forgets what the reader does not want back', async () => {
  expect(noteStore.undone()).toEqual(['1']);
  await click('[data-close-button]');
  expect(shown()).toEqual([]);
  expect(noteStore.undone()).toEqual([]);
});
