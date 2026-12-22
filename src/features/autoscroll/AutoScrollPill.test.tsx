// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AutoScrollPill } from './AutoScrollPill';

it('shows the state and does everything the keys do; the text gets the focus when it goes', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.body.appendChild(document.createElement('div'));
  const text = document.body.appendChild(document.createElement('div'));
  text.tabIndex = -1;
  const root = createRoot(container);
  const onAction = vi.fn();
  const onHold = vi.fn();
  const home = () => text;
  const render = (paused: boolean) =>
    act(async () =>
      root.render(
        <AutoScrollPill
          paused={paused}
          speedLabel="40 px/s"
          onAction={onAction}
          onHold={onHold}
          focusHome={home}
        />,
      ),
    );
  await render(false);
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Auto-scroll 40 px/s');
  const press = (label: string) =>
    act(async () => container.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
  for (const label of ['Slower', 'Pause', 'Faster', 'Stop auto-scroll']) await press(label);
  expect(onAction.mock.calls.flat()).toEqual([
    'autoscroll.slower',
    'autoscroll.pause',
    'autoscroll.faster',
    'autoscroll.toggle',
  ]);
  await render(true);
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Auto-scroll Paused');
  await act(async () => container.querySelector<HTMLElement>('[aria-label="Resume"]')!.focus());
  expect(onHold).toHaveBeenLastCalledWith(true);
  await act(async () => root.render(null));
  expect(document.activeElement).toBe(text);
  await act(async () => root.unmount());
  container.remove();
  text.remove();
});
