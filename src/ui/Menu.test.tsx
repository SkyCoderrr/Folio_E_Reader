// @vitest-environment jsdom
import { act, useLayoutEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { Menu } from './Menu';

/** A press; `pointerType` 'mouse' marks it as a mouse gesture for Base UI's close type (jsdom leaves it empty). */
const press = (el: Element, pointerType = '') => {
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
    el.dispatchEvent(
      new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        detail: 1,
        pointerType,
      }),
    );
};
const item = (label: string) =>
  [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent?.startsWith(label)) as HTMLElement;
/** A menu that is open and visible (not closing: `data-ending-style` is instant, kit.module.css). */
const openMenus = () => document.querySelectorAll('[role="menu"][data-open]:not([data-ending-style])').length;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => new Promise((r) => setTimeout(r, 300))); // Base UI's pending close work
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});
async function mount(ui: React.ReactNode) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(ui));
  return container;
}

it('G-PM5: one click on Settings runs the command once and the menu is gone in the frame Settings appears', async () => {
  const seenWithSettings: number[] = [];
  const other = vi.fn();
  const settings = vi.fn();
  function Settings() {
    // The first frame that paints Settings (rAF runs before that paint): no menu may be left in it.
    useLayoutEffect(() => void requestAnimationFrame(() => seenWithSettings.push(openMenus())), []);
    return <div data-testid="settings" />;
  }
  function App() {
    const [screen, setScreen] = useState(false);
    return (
      <>
        <Menu
          items={[
            {
              label: 'Settings',
              onSelect: () => {
                settings();
                setScreen(true);
              },
            },
            { label: 'Appearance', onSelect: other },
          ]}
          trigger={<button type="button" aria-label="More" />}
        />
        {screen && <Settings />}
      </>
    );
  }
  const container = await mount(<App />);
  await act(async () => press(container.querySelector('[aria-label="More"]')!));
  expect(openMenus()).toBe(1);
  // One synchronous act: no close-complete callback, timeout or animation is waited for.
  act(() => press(item('Settings'), 'mouse'));
  expect(openMenus()).toBe(0);
  expect(settings).toHaveBeenCalledTimes(1);
  expect(other).not.toHaveBeenCalled();
  expect(container.querySelector('[data-testid="settings"]')).not.toBeNull();
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(seenWithSettings).toEqual([0]);
  expect(settings).toHaveBeenCalledTimes(1);
});

it('G-PM5 (fb4): command menus have no exit fade', () => {
  const css = readFileSync('src/ui/kit.module.css', 'utf8');
  expect(css).toMatch(/\.menuPopup\[data-ending-style\]\s*\{\s*transition:\s*none;/);
  expect(readFileSync('src/ui/Menu.tsx', 'utf8')).not.toMatch(/onOpenChangeComplete|setTimeout/);
});

it.each(['Tab', 'Shift+Tab'])('%s closes a menu, and the focus goes back', async (chord) => {
  const container = await mount(
    <Menu items={[{ label: 'One', onSelect: vi.fn() }]} trigger={<button type="button">More</button>} />,
  );
  const more = container.querySelector('button')!;
  await act(async () => press(more));
  expect(document.activeElement?.closest('[role="menu"]')).not.toBeNull();
  const tab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: chord !== 'Tab', bubbles: true, cancelable: true });
  await act(async () => void document.activeElement!.dispatchEvent(tab));
  expect(tab.defaultPrevented).toBe(true); // else the browser goes on to what comes after the page
  expect(openMenus()).toBe(0);
  expect(document.activeElement).toBe(more);
});
