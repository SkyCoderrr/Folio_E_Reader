// @vitest-environment jsdom
/** Without React's StrictMode, as in the built app: that registers everything a second time. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { overlays, useOverlay } from './overlayStore';

let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  expect(overlays.any()).toBe(false);
  document.body.innerHTML = '';
});
function Bar({ onClose }: { onClose: () => void }) {
  useOverlay('bar', 'bar', true, onClose);
  return null;
}

it('a bar that takes the place of the one before is there, and gives way like any other', async () => {
  const [first, second] = [vi.fn(), vi.fn()];
  await act(async () => root.render(<Bar key={1} onClose={first} />));
  await act(async () => root.render(<Bar key={2} onClose={second} />));
  expect(overlays.snapshot().map((o) => o.id)).toEqual(['bar']);
  overlays.open({ id: 'go to', kind: 'popover' });
  expect(second).toHaveBeenCalledOnce();
  expect(first).not.toHaveBeenCalled();
  overlays.close('go to');
});

it('what goes as something else comes does not have to make way for it', async () => {
  const [first, second] = [vi.fn(), vi.fn()];
  const One = ({ id, onClose }: { id: string; onClose: () => void }) => {
    useOverlay(id, 'popover', true, onClose);
    return null;
  };
  await act(async () => root.render(<One key="a" id="a" onClose={first} />));
  await act(async () => root.render(<One key="b" id="b" onClose={second} />));
  expect(overlays.snapshot().map((o) => o.id)).toEqual(['b']);
  expect(first).not.toHaveBeenCalled();
});
