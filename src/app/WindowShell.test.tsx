// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppInfo, BookRecord } from '@contract/types';

const ipc = vi.hoisted(() => ({
  mode: 'custom',
  fullscreen: false,
  invoke: vi.fn(),
  handlers: new Map<string, (payload: unknown) => void>(),
}));
vi.mock('../ipc/commands', async (original) => ({
  ...(await original<typeof import('../ipc/commands')>()),
  invoke: ipc.invoke,
}));
vi.mock('../ipc/events', () => ({
  listen: vi.fn(async (name: string, handler: (payload: unknown) => void) => {
    ipc.handlers.set(name, handler);
    return () => undefined;
  }),
}));

import { overlays } from '../state/overlayStore';
import { useLibrary } from '../state/libraryStore';
import { useSettings } from '../state/settingsStore';
import { TitleBar } from '../ui/TitleBar';
import { Button, Dialog, DialogClose } from '../ui/kit';
import { useNavigationKeys } from '../state/navigation';
import { WindowShell } from './WindowShell';

const state = () => ({
  maximized: false, minimized: false, fullscreen: ipc.fullscreen, focused: true, visible: true, scaleFactor: 1,
});
/** Clears itself on Escape and takes the key for it, as every field that uses Escape does. */
function Search() {
  const [query, setQuery] = useState('');
  return (
    <input
      aria-label="Search"
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !query) return;
        e.preventDefault();
        setQuery('');
      }}
    />
  );
}
const quit = vi.fn();
/** The part of MainApp that has the keys. */
function Keys() {
  useNavigationKeys(quit);
  return null;
}
function App() {
  return (
    <>
      <Keys />
      <TitleBar title="Folio" />
      <Search />
      <p>Page</p>
      <Dialog
        trigger={<button>Remove</button>}
        title="Remove?"
        actions={
          <DialogClose>
            <Button>Cancel</Button>
          </DialogClose>
        }
      />
    </>
  );
}
let root: Root;
let host: HTMLElement;
async function mount(mode: AppInfo['titleBarMode'] = 'custom') {
  ipc.mode = mode;
  await act(async () =>
    root.render(
      <WindowShell>
        <App />
      </WindowShell>,
    ),
  );
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  ipc.fullscreen = false;
  ipc.invoke.mockImplementation(async (command: string, args: { fullscreen: boolean }) => {
    if (command === 'app_info') return { titleBarMode: ipc.mode };
    if (command === 'window_get_state') return state();
    if (command === 'window_set_fullscreen') {
      ipc.fullscreen = args.fullscreen;
      ipc.handlers.get('window://state-changed')!(state());
    }
    return null;
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  overlays.reset();
  useLibrary.setState({ opened: null });
  vi.clearAllMocks();
});
const key = async (code: string, target: EventTarget = document.body, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true, ...init });
  await act(async () => void target.dispatchEvent(e));
  await act(async () => void target.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true })));
  return e;
};
const calls = (command: string) => ipc.invoke.mock.calls.filter(([c]) => c === command).length;
const field = () => host.querySelector('input')!;

it('F11 toggles full screen and Escape leaves it on a screen without a book', async () => {
  await mount();
  expect((await key('Escape')).defaultPrevented).toBe(false);
  expect(calls('window_set_fullscreen')).toBe(0);
  await key('F11');
  expect(ipc.fullscreen).toBe(true);
  await key('Escape');
  expect(ipc.fullscreen).toBe(false);
  await key('F11');
  await key('F11');
  expect(ipc.fullscreen).toBe(false);
});

it('works from a text field; Escape clears a filled one first', async () => {
  await mount();
  await key('F11', field());
  expect(ipc.fullscreen).toBe(true);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'alice');
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(field().value).toBe('alice');
  await key('Escape', field());
  expect(field().value).toBe('');
  expect(ipc.fullscreen).toBe(true);
  await key('Escape', field());
  expect(ipc.fullscreen).toBe(false);
});

it('follows a rebinding, but a letter typed into a field stays a letter', async () => {
  const before = useSettings.getState().settings;
  useSettings.setState({ settings: { ...before, keybindings: { 'fullscreen.toggle': ['F'] } } });
  await mount();
  await key('F11');
  await key('KeyF', field());
  expect(ipc.fullscreen).toBe(false);
  await key('KeyF');
  expect(ipc.fullscreen).toBe(true);
  useSettings.setState({ settings: before });
});

it('Escape that closes a dialog does not also leave full screen; F11 works over it', async () => {
  await mount();
  await key('F11');
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Remove')!.click());
  const dialog = () => document.querySelector('[role=dialog]');
  await key('F11', dialog()!);
  expect(ipc.fullscreen).toBe(false);
  await key('F11', dialog()!);
  await key('Escape', dialog()!);
  expect(dialog()).toBeNull();
  expect(ipc.fullscreen).toBe(true);
  await key('Escape');
  expect(ipc.fullscreen).toBe(false);
});

it('toggles once per press however often a book forwards it', async () => {
  await mount();
  useLibrary.setState({ opened: { id: 'a' } as BookRecord });
  const press = () => new KeyboardEvent('keydown', { code: 'F11', key: 'F11', bubbles: true, cancelable: true });
  await act(async () => {
    document.body.dispatchEvent(press());
    document.body.dispatchEvent(press());
  });
  expect(calls('window_set_fullscreen')).toBe(1);
  expect(ipc.fullscreen).toBe(true);
});

it('draws no caption buttons under the native title bar, but still offers the way out of full screen', async () => {
  await mount('custom');
  expect(host.querySelector('[aria-label="Close"]')).not.toBeNull();
  await act(async () => root.unmount());
  root = createRoot(host);
  await mount('native');
  for (const label of ['Minimize', 'Maximize', 'Close'])
    expect(host.querySelector(`[aria-label="${label}"]`)).toBeNull();
  await key('F11');
  const exit = [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Exit full screen'))!;
  await act(async () => exit.click());
  expect(ipc.fullscreen).toBe(false);
});

it('never drops focus when full screen swaps the window buttons', async () => {
  await mount();
  host.querySelector<HTMLElement>('[aria-label="Maximize"]')!.focus();
  await key('F11');
  expect(document.activeElement).toBe(host.querySelector('header'));
  const exit = [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Exit full screen'))!;
  exit.focus();
  const surface = document.createElement('div');
  surface.tabIndex = -1;
  surface.dataset.readingSurface = '';
  host.append(surface);
  await act(async () => exit.click());
  expect(document.activeElement).toBe(surface);
  expect(host.querySelector('header')!.hasAttribute('tabindex')).toBe(false); // a click cannot focus it
  // Focus anywhere else stays where it is.
  field().focus();
  await key('F11', field());
  expect(document.activeElement).toBe(field());
});

it('leaves the title bar under Settings unfocusable', async () => {
  // jsdom ignores inert; a browser refuses focus inside it.
  const focus = HTMLElement.prototype.focus;
  const spy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
    if (!this.closest('[inert]')) focus.call(this, options);
  });
  await act(async () =>
    root.render(
      <WindowShell>
        <Keys />
        <div inert>
          <TitleBar title="Book" />
        </div>
        <TitleBar title="Settings" />
      </WindowShell>,
    ),
  );
  await key('F11');
  const [reader, settings] = host.querySelectorAll('header');
  expect(document.activeElement).toBe(settings);
  expect(reader.hasAttribute('tabindex')).toBe(false);
  settings.blur();
  expect(settings.hasAttribute('tabindex')).toBe(false);
  spy.mockRestore();
});

it('never shows the browser page menu, except on text fields', async () => {
  await mount();
  const menu = (target: Element) => {
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };
  expect(menu(host.querySelector('p')!)).toBe(true);
  expect(menu(field())).toBe(false);
  expect(calls('window_show_system_menu')).toBe(0);
  expect(menu(host.querySelector('header')!)).toBe(true);
  expect(calls('window_show_system_menu')).toBe(1);
  expect(menu(host.querySelector('header button')!)).toBe(true);
  expect(calls('window_show_system_menu')).toBe(1);
});

it('the title bar is a drag region for a finger, and not for a mouse', async () => {
  const pointer = (type: string, pointerType: string) =>
    act(async () => {
      window.dispatchEvent(Object.assign(new Event(type), { pointerType }));
    });
  const touch = () => document.documentElement.hasAttribute('data-touch');
  await mount();
  expect(touch()).toBe(false);
  await pointer('pointerdown', 'touch');
  expect(touch()).toBe(true);
  await pointer('pointermove', 'touch');
  expect(touch()).toBe(true);
  await pointer('pointermove', 'mouse');
  expect(touch()).toBe(false);
});
