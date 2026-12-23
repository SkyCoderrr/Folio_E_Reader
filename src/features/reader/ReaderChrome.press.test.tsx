// @vitest-environment jsdom
/** A press on the reading surface, in the margin and inside a book iframe alike. What it closes: overlayStore.test. */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { reportPress, type SurfacePress } from '../../engine/input/pressArbiter';
import { overlays, type Overlay } from '../../state/overlayStore';
import { Popover } from '../../ui/Popover';
import { ReaderChrome } from './ReaderChrome';

vi.mock('../../ui/TitleBar', () => ({ TitleBar: ({ actions }: { actions: ReactNode }) => <div>{actions}</div> }));

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
let root: Root;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  overlays.reset();
});

const used = vi.fn<(press: SurfacePress) => void>();
async function setup() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  used.mockClear();
  const container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () =>
    root.render(
      <ReaderChrome
        autoHideDelayMs={50}
        layout={{ pagesPerView: 1, onPagesPerViewChange: () => undefined }}
        onPressUsed={used}
        footer={
          <Popover label="Go to" trigger={<button aria-label="Go to">37%</button>}>
            <p>places</p>
          </Popover>
        }
      >
        <div data-reading-surface="">
          <iframe title="book" id="book" />
        </div>
        <div id="elsewhere" />
      </ReaderChrome>,
    ),
  );
}
const surface = () => document.querySelector<HTMLElement>('[data-reading-surface]')!;
const popup = () => document.querySelector('[role="dialog"]');
const visible = () => document.querySelector<HTMLElement>('[data-visible]')!.dataset.visible;
type Init = PointerEventInit & { target?: EventTarget };
/** The whole press as a mouse makes it: which of its events reach the surface unchanged. */
const inMargin = async (init: Init = {}) => {
  const seen: string[] = [];
  const target = init.target ?? surface();
  const listen = (e: Event) => void (e.defaultPrevented || seen.push(e.type));
  const types = init.button ? ['pointerdown', 'mousedown'] : ['pointerdown', 'mousedown', 'click'];
  types.forEach((t) => target.addEventListener(t, listen));
  for (const type of types)
    await act(
      async () =>
        void target.dispatchEvent(
          new (type === 'pointerdown' ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, clientY: 300, ...init }),
        ),
    );
  types.forEach((t) => target.removeEventListener(t, listen));
  return seen.slice(1);
};
/** What a section's frame reports when the press happened inside it. */
const inBook = async (init: Init = {}) => {
  const frame = document.querySelector('iframe')!;
  let press!: SurfacePress;
  await act(
    async () =>
      void (press = reportPress(new PointerEvent('pointerdown', { clientY: 300, ...init }), frame, frame.contentWindow!)),
  );
  return press;
};
const panel = (nature: Partial<Overlay> = {}) => {
  const close = vi.fn();
  overlays.open({ id: 'panel', kind: 'panel', close, ...nature });
  return close;
};

it.each([
  ['Layout', 'margin'],
  ['Go to', 'margin'],
  ['Layout', 'book'],
  ['Go to', 'book'],
])('a press closes the open %s popover and is used up by that (%s)', async (name, where) => {
  await setup();
  await act(async () => document.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!.click());
  await wait(50);
  expect(popup()).not.toBeNull();
  if (where === 'book') expect((await inBook()).consumed).toBe('press');
  else expect(await inMargin()).toEqual([]);
  await wait(400);
  expect(popup()).toBeNull();
  expect(used).toHaveBeenCalledOnce();
});

it('with nothing open, or only what is kept, a press is left alone: page turns, links and selecting work', async () => {
  await setup();
  const close = panel({ kept: () => true });
  expect((await inBook()).consumed).toBe(false);
  expect(await inMargin()).toEqual(['mousedown', 'click']);
  expect(close).not.toHaveBeenCalled();
  expect(used).not.toHaveBeenCalled();
});

it.each([1, 2])('button %i closes what is open too, and still does its own work', async (button) => {
  await setup();
  let close = panel();
  expect(await inMargin({ button })).toEqual(['mousedown']);
  expect(close).toHaveBeenCalledWith('press');
  close = panel();
  await inBook({ button });
  expect(close).toHaveBeenCalledWith('press');
});

it('only that one press is used up', async () => {
  await setup();
  panel();
  expect(await inMargin()).toEqual([]);
  expect(await inMargin()).toEqual(['mousedown', 'click']);
});

it('behind the bar at a passage a new selection can begin; only the click is used up', async () => {
  await setup();
  overlays.open({ id: 'bar', kind: 'bar', close: vi.fn(), passes: () => false });
  expect(await inMargin()).toEqual(['mousedown']);
  overlays.open({ id: 'bar', kind: 'bar', close: vi.fn(), passes: () => true });
  expect(await inMargin()).toEqual(['mousedown', 'click']);
});

it('a press outside the reading surface is not a surface press', async () => {
  await setup();
  const close = panel();
  await inMargin({ target: document.getElementById('elsewhere')! });
  expect(close).not.toHaveBeenCalled();
});

it('the first tap of a finger at an edge only brings the hidden bar up; the next one is for the text', async () => {
  await setup();
  const bar = document.querySelector<HTMLElement>('[data-visible] > div')!;
  bar.getBoundingClientRect = () => ({ top: 0, bottom: 40 }) as DOMRect;
  document.querySelector('footer')!.getBoundingClientRect = () => ({ top: 750, bottom: 800 }) as DOMRect;
  const touch = { pointerType: 'touch', clientY: 8 };
  expect(visible()).toBe('false');
  expect(await inMargin(touch)).toEqual([]);
  expect(visible()).toBe('true');
  expect(await inMargin({ pointerType: 'touch', clientY: 300 })).toEqual(['mousedown', 'click']);
  await wait(100);
  expect(visible()).toBe('false');
  expect(await inMargin({ ...touch, clientY: 760 })).toEqual([]);
  expect(visible()).toBe('true');
  await inMargin({ pointerType: 'touch' });
  await wait(100);
  expect(await inMargin({ ...touch, pointerType: 'mouse' })).toEqual(['mousedown', 'click']);
});
