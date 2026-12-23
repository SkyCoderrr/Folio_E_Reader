// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import openExample from '../../../contract/examples/book_open.json';
import type { BookRecord } from '@contract/types';
import { useSettings } from '../../state/settingsStore';
import type { Settings } from '@contract/types';
import type { SurfacePress } from '../../engine/input/pressArbiter';
import { here, openSettings } from '../../state/navigation';
import { overlays } from '../../state/overlayStore';
import { noteEditor } from '../notes/noteEditor';
import { noteRow } from '../notes/testRows';
import { mocks } from './readerViewMocks';
import { container, saveRef, back, disk, open, key, emit, button, sidebar, controlledFrames, relocate, withBookmarks, mark, bookWithText, field, inField, tabNow, loadSection, popup, surface, holding } from './readerViewHarness';

vi.mock('../../engine/book/epubSource', async () => (await import('./readerViewMocks')).epubSourceModule());
vi.mock('../../engine/renderers/createRenderer', async (original) => (await import('./readerViewMocks')).createRendererModule(original));
vi.mock('../../engine/input/smoothScroller', async () => (await import('./readerViewMocks')).smoothScrollerModule());
vi.mock('@tauri-apps/api/core', async () => (await import('./readerViewMocks')).tauriCoreModule());
vi.mock('../../ipc/commands', async (original) => (await import('./readerViewMocks')).commandsModule(original));
vi.mock('../../ipc/events', async () => (await import('./readerViewMocks')).eventsModule());
vi.mock('../../ui/useWindowState', async () => (await import('./readerViewMocks')).useWindowStateModule());
vi.mock('../../ui/TitleBar', async () => (await import('./readerViewMocks')).titleBarModule());
vi.mock('../../ui/Toaster', async () => (await import('./readerViewMocks')).toasterModule());
vi.mock('sonner', async () => (await import('./readerViewMocks')).sonnerModule());
vi.mock('@tauri-apps/api/webview', async () => (await import('./readerViewMocks')).webviewModule());
vi.mock('./ReaderChrome', async () => (await import('./readerViewMocks')).readerChromeModule());
vi.mock('../txt/TxtSettingsDialogs', async (original) => (await import('./readerViewMocks')).txtDialogsModule(original));

it('toggles fullscreen, escapes fullscreen first, and flushes on boss hide', async () => {
  await open();
  await key('F11');
  await key('Escape');
  expect(back).not.toHaveBeenCalled();
  expect(mocks.invoke).toHaveBeenCalledWith('window_set_fullscreen', { fullscreen: true });
  expect(mocks.invoke).toHaveBeenCalledWith('window_set_fullscreen', { fullscreen: false });
  await act(async () => mocks.listeners.get('boss://hidden')?.());
  expect(mocks.saved).toEqual(mocks.current);
  await saveRef.current?.();
  expect(mocks.saved).toEqual(mocks.current);
});
describe('with Settings over the book', () => {
  const resize = (width: number) =>
    act(async () => {
      window.innerWidth = width;
      window.dispatchEvent(new Event('resize'));
    });
  const isOpen = () => sidebar().getAttribute('data-open') === 'true';
  const remembered = () => useSettings.getState().settings.ui.tocOpen;
  it('Escape leaves Settings, whatever the window has done to the sidebar under it', async () => {
    disk.ui.tocOpen = true;
    window.innerWidth = 900;
    await open();
    expect(isOpen()).toBe(false);
    await act(async () => openSettings());
    await resize(1500);
    await key('Escape');
    expect(here()).toBe('book');
    expect([isOpen(), remembered()]).toEqual([true, true]); // it has its room again
    await key('Escape');
    expect([isOpen(), remembered()]).toEqual([false, false]); // and now the reader closed it
  });
  it('what opens in Settings does not close the panels of the book', async () => {
    disk.ui.tocOpen = true;
    window.innerWidth = 1500;
    await open();
    await key('KeyA');
    await act(async () => openSettings());
    await act(async () => overlays.open({ id: 'x', kind: 'popover', close: () => undefined }));
    await key('Escape');
    expect(here()).toBe('settings');
    await key('Escape');
    expect(isOpen()).toBe(true);
    expect(overlays.snapshot().map((o) => o.id)).toEqual(['reader.sidebar', 'reader.appearance']);
  });
  it('Escape does not reach the panels and the note of the book', async () => {
    window.innerWidth = 1500;
    await open();
    await key('KeyT');
    await act(async () => void noteEditor.open({ row: noteRow('1') }));
    await act(async () => openSettings());
    await key('Escape');
    expect(here()).toBe('book');
    expect(isOpen()).toBe(true);
    expect(noteEditor.get()).not.toBeNull();
    noteEditor.discard();
  });
  it('a search that was asked for before the text was there does not open under it', async () => {
    const ready = holding('bookmarks_list');
    await open();
    await key('KeyF', { ctrlKey: true });
    await act(async () => openSettings());
    await ready();
    await key('Escape');
    expect(here()).toBe('book');
    expect(isOpen()).toBe(false);
  });
});
it('returns focus to the reader when Escape closes a focused TOC', async () => {
  await open();
  await key('KeyT');
  const row = container.querySelector<HTMLElement>('[role="treeitem"]')!;
  await act(async () => row.focus());
  expect(document.activeElement).toBe(row);
  await key('Escape');
  expect(sidebar().getAttribute('data-open')).toBe('false');
  expect(document.activeElement).toBe(container.querySelector('.reader-mount'));
  expect(back).not.toHaveBeenCalled();
});
it('routes T / Ctrl+B / Esc and mouse toggle with the requested tab and motion', async () => {
  window.innerWidth = 1280; // the sidebar beside the text: it and Appearance leave each other alone
  await open();
  await key('KeyT');
  expect(sidebar().getAttribute('data-open')).toBe('true');
  expect(sidebar().getAttribute('data-animate')).toBe('false');
  expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(
    'Contents',
  );
  await key('KeyT');
  expect(sidebar().getAttribute('data-open')).toBe('false');
  await key('KeyB', { ctrlKey: true });
  expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(
    'Bookmarks',
  );
  await key('Escape');
  expect(sidebar().getAttribute('data-open')).toBe('false');
  expect(back).not.toHaveBeenCalled();
  await key('KeyA');
  await key('KeyT');
  const appearance = container.querySelector('aside[aria-label="Appearance"]')!;
  await act(async () =>
    ['keydown', 'keyup'].forEach((type) =>
      appearance.dispatchEvent(
        new KeyboardEvent(type, { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
      ),
    ),
  );
  expect(sidebar().getAttribute('data-open')).toBe('false');
  expect(appearance.getAttribute('data-open')).toBe('true');
  await act(async () =>
    ['keydown', 'keyup'].forEach((type) =>
      appearance.dispatchEvent(
        new KeyboardEvent(type, { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
      ),
    ),
  );
  expect(appearance.getAttribute('data-open')).toBe('false');
  await act(async () => button('Sidebar toggle').click());
  expect(sidebar().getAttribute('data-animate')).toBe('true');
  await key('KeyA');
  await key('Escape');
  expect(sidebar().getAttribute('data-open')).toBe('true');
  await key('Escape');
  expect(sidebar().getAttribute('data-open')).toBe('false');
  expect(back).not.toHaveBeenCalled();
});
it('follows relocate events (the one current chapter) and navigates TOC hrefs through goTo', async () => {
  await open();
  await key('KeyT');
  await act(async () => emit('relocate', { locator: mocks.current, reason: 'mount' }));
  expect(container.querySelector('[aria-current="true"]')?.textContent).toMatch(/^Second chapter/);
  await act(async () =>
    emit('relocate', { locator: { ...mocks.current, sectionIndex: 0 }, reason: 'scroll' }),
  );
  expect(container.querySelector('[aria-current="true"] [title="First chapter"]')?.textContent).toBe('First chapter');
  await act(async () =>
    (container.querySelectorAll('[role="treeitem"]')[1] as HTMLElement).click(),
  );
  expect(mocks.goTo).toHaveBeenCalledWith({ href: 'two' });
});

// ── Batch 3 regressions ──
it('Escape never leaves the book: panel first, then fullscreen, then nothing', async () => {
  await open();
  await key('Escape');
  expect(back).not.toHaveBeenCalled();
  await key('KeyT');
  await key('F11');
  await key('Escape'); // closes the Contents panel
  expect(container.querySelector('aside[aria-label="Contents"]')?.getAttribute('data-open')).toBe('false');
  expect(mocks.window).toEqual({ fullscreen: true });
  await key('Escape'); // leaves fullscreen
  expect(mocks.window).toEqual({ fullscreen: false });
  await key('Escape'); // nothing left: stays in the book
  await key('Escape');
  expect(back).not.toHaveBeenCalled();
  await key('KeyW', { ctrlKey: true }); // leaving the book is its own shortcut
  expect(back).toHaveBeenCalledOnce();
});
// ── G0: the reading keys follow focus, not whether a panel is open ──
const keyOn = (target: EventTarget, code: string) =>
  act(async () => {
    const down = new KeyboardEvent('keydown', { code, key: code === 'Space' ? ' ' : code, bubbles: true, cancelable: true });
    target.dispatchEvent(down);
    target.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
    return down;
  });
const mouseClick = (el: Element, detail = 1) =>
  act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })));
it('G0: with the Contents panel open (pinned) and focus not inside it, the reading keys work', async () => {
  await open();
  await key('KeyT');
  expect(container.querySelector('aside[aria-label="Contents"]')?.getAttribute('data-open')).toBe('true');
  await key('PageDown');
  expect(mocks.page).toHaveBeenCalledWith(1);
  await key('ArrowLeft'); // page.prev
  expect(mocks.page).toHaveBeenLastCalledWith(-1);
  await key('Escape'); // Escape still closes the panel first
  expect(container.querySelector('aside[aria-label="Contents"]')?.getAttribute('data-open')).toBe('false');
});
it('G0: focus on a plain chrome button: Space/Enter go to the button, arrows and PgDn still read', async () => {
  await open();
  const toggle = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Sidebar toggle')!;
  toggle.focus();
  const space = await keyOn(toggle, 'Space');
  expect(space.defaultPrevented).toBe(false); // the button activates
  const enter = await keyOn(toggle, 'Enter');
  expect(enter.defaultPrevented).toBe(false);
  expect(mocks.page).not.toHaveBeenCalled();
  await keyOn(toggle, 'PageDown');
  expect(mocks.page).toHaveBeenCalledWith(1);
  await keyOn(toggle, 'ArrowRight');
  expect(mocks.page).toHaveBeenCalledTimes(2);
});
it.each([
  ['the TOC tree', 'tree'],
  ['a text field', 'input'],
  ['a slider', 'slider'],
  ['a listbox', 'listbox'],
  ['a select', 'select'],
])('G0: focus inside %s leaves the reading keys to that control', async (_name, kind) => {
  await open();
  await key('KeyT');
  let el: HTMLElement;
  if (kind === 'tree') el = container.querySelector('[role="treeitem"]')!;
  else {
    el = document.createElement(kind === 'input' || kind === 'select' ? kind : 'div');
    if (kind === 'slider' || kind === 'listbox') el.setAttribute('role', kind);
    el.tabIndex = 0;
    container.append(el);
  }
  expect(el).toBeTruthy();
  el.focus();
  await keyOn(el, 'PageDown');
  await keyOn(el, 'End');
  await keyOn(el, 'Space');
  expect(mocks.page).not.toHaveBeenCalled();
  expect(mocks.edge).not.toHaveBeenCalled();
});
it('G0: an open menu, popover or dialog turns the reading keys off', async () => {
  await open();
  await act(async () => overlays.open({ id: 'menu', kind: 'modal' }));
  await key('PageDown');
  expect(mocks.page).not.toHaveBeenCalled();
  await act(async () => overlays.close('menu'));
  await key('PageDown');
  expect(mocks.page).toHaveBeenCalledWith(1);
});

it('while a popover is open the keys of the other parts take its place, and the reading keys are off', async () => {
  await open();
  await relocate({}, 'mount');
  const close = vi.fn();
  const popover = () => act(async () => overlays.open({ id: 'x', kind: 'popover', close }));
  await popover();
  await key('PageDown');
  await key('Space');
  expect(mocks.page).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  for (const [code, init] of [['KeyT', {}], ['KeyA', {}], ['KeyG', { ctrlKey: true }], ['ArrowLeft', { altKey: true }]] as const) {
    close.mockClear();
    await popover();
    await key(code, init);
    expect(close, code).toHaveBeenCalledOnce();
  }
});

it('the wheel over whatever floats on the text moves the book, and closes what was opened at a place', async () => {
  withBookmarks([mark('1', 50)]);
  mocks.rect.mockReturnValue({ left: 260, right: 270, top: 200, bottom: 224, marginLeft: 100 });
  await open();
  await relocate({}, 'mount');
  await act(async () => noteEditor.open({ row: noteRow('1', { bookId: openExample.result.book.id }) }));
  const bookmark = await vi.waitFor(() => container.querySelector('[data-bookmark-marks] button')!);
  const card = container.querySelector('[data-note-card]')!;
  const field = card.querySelector('textarea')!;
  const wheel = (target: Element, init: WheelEventInit = {}) =>
    act(async () => void target.dispatchEvent(new WheelEvent('wheel', { deltaY: 90, bubbles: true, cancelable: true, ...init })));
  for (const target of [bookmark, card, card.querySelector('button')!, field]) {
    const close = vi.fn();
    mocks.wheel.mockClear();
    await act(async () => overlays.open({ id: 'x', kind: 'popover', close }));
    await wheel(target);
    expect(mocks.wheel).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledWith('move');
  }
  // What scrolls itself keeps the wheel, and Ctrl makes the text larger.
  mocks.wheel.mockClear();
  Object.defineProperty(field, 'scrollHeight', { value: 500 });
  field.style.overflowY = 'auto';
  await wheel(field);
  await wheel(card, { ctrlKey: true });
  await wheel(sidebar());
  expect(mocks.wheel).not.toHaveBeenCalled();
  await act(async () => noteEditor.discard());
});

it('G0: a pointer click on a chrome button or a TOC entry gives the text the keyboard; keyboard activation keeps focus', async () => {
  await open();
  const mount = container.querySelector('.reader-mount') as HTMLElement;
  const toggle = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Sidebar toggle')!;
  toggle.focus();
  await mouseClick(toggle, 0); // Enter/Space on the button: a click with detail 0
  expect(document.activeElement).toBe(toggle);
  expect(container.querySelector('aside[aria-label="Contents"]')?.getAttribute('data-open')).toBe('true');
  const entry = [...container.querySelectorAll('[role="treeitem"]')].find((e) =>
    e.textContent?.includes('Second chapter'),
  ) as HTMLElement;
  entry.focus();
  await mouseClick(entry);
  expect(mocks.goTo).toHaveBeenCalledWith({ href: 'two' });
  expect(document.activeElement).toBe(mount);
  await key('PageDown'); // no extra click needed
  expect(mocks.page).toHaveBeenCalledWith(1);
  toggle.focus();
  await mouseClick(toggle);
  expect(document.activeElement).toBe(mount);
  const field = document.createElement('input');
  container.append(field);
  field.focus();
  await mouseClick(field); // a value control keeps focus after a pointer press
  expect(document.activeElement).toBe(field);
});
it('Space on a focused chrome button activates the button and does not turn a page', async () => {
  await open();
  const toggle = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Sidebar toggle')!;
  toggle.focus();
  await act(async () => {
    const down = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true });
    toggle.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);
    toggle.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true }));
  });
  expect(mocks.page).not.toHaveBeenCalled();
  await key('Space'); // focus on the text again (window target): Space pages
  expect(mocks.page).toHaveBeenCalledWith(1);
});

it('exposes toolbar pinning and auto-scroll through More with live shortcuts', async () => {
  const frame = controlledFrames();
  await open();
  const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
  await act(async () => button('Keep toolbar visible').click());
  expect(button('Auto-hide toolbar')).toBeTruthy();
  await act(async () => button('Start auto-scroll').click());
  await frame(100);
  expect(mocks.scrollBy).toHaveBeenCalled();
  await act(async () => button('Stop auto-scroll').click());
  expect(button('Start auto-scroll')).toBeTruthy();
});
it('does not register the saved sidebar after disposal during settings load', async () => {
  const { ReaderSession } = await import('./session/ReaderSession');
  const original = mocks.invoke.getMockImplementation()!;
  let release!: (settings: Settings) => void;
  mocks.invoke.mockImplementation(async (command: string, args: never) => command === 'settings_get'
    ? new Promise<Settings>((resolve) => { release = resolve; }) : original(command, args));
  const session = new ReaderSession(openExample.result.book as BookRecord, container, { onBack: back });
  await act(async () => session.start());
  session.dispose();
  disk.ui.tocOpen = true;
  await act(async () => release(disk));
  expect(overlays.snapshot()).toEqual([]);
  expect(mocks.invoke.mock.calls.some(([name]) => name === 'book_open')).toBe(false);
});

it('a sidebar over the text closes once it was used, or on a press on the text; beside the text it stays', async () => {
  await open();
  await relocate({}, 'mount');
  const tree = () => container.querySelectorAll<HTMLElement>('[role="treeitem"]');
  await key('KeyT');
  expect(document.activeElement).toBe(tree()[1]); // opened by key: the current chapter has the focus
  await act(async () => tree()[0]!.click());
  expect(sidebar().getAttribute('data-open')).toBe('false');
  expect(document.activeElement).toBe(container.querySelector('.reader-mount'));
  expect(useSettings.getState().settings.ui.tocOpen).toBe(false); // a single use is not remembered
  const pressText = () => overlays.press({ button: 0, shiftKey: false, touch: false, x: 0, y: 0, consumed: false });
  await key('KeyT');
  await act(async () => void expect(pressText()).toBe('press'));
  expect(sidebar().getAttribute('data-open')).toBe('false');
  window.innerWidth = 1280;
  await key('KeyT');
  await act(async () => tree()[0]!.click());
  await act(async () => void expect(pressText()).toBe(false));
  expect(sidebar().getAttribute('data-open')).toBe('true');
  expect(useSettings.getState().settings.ui.tocOpen).toBe(true);
});
it.each([[700, 'false'], [1280, 'true']])('at %i px a remembered sidebar opens with the book: %s', async (width, expected) => {
  window.innerWidth = width;
  disk.ui.tocOpen = true;
  await open();
  expect(sidebar().getAttribute('data-open')).toBe(expected);
});

describe('Escape leads back to where the keyboard was', () => {
  const note = () => document.querySelector<HTMLTextAreaElement>('[data-note-card] textarea');
  const at = (el: () => Element | null) =>
    act(() => vi.waitFor(() => (expect(el()).not.toBeNull(), expect(document.activeElement).toBe(el()))));
  const press = (el: Element, k: string) =>
    act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })));
  const goTo = () => document.querySelector<HTMLInputElement>('#reader-goto');
  const text = () => container.querySelector<HTMLElement>('.reader-mount');
  beforeEach(async () => {
    window.innerWidth = 1280;
    bookWithText();
    await open();
    await relocate({ sectionIndex: 0, charOffset: 0, progress: 0.1 });
    await act(async () => noteEditor.open({ row: noteRow('1', { bookId: openExample.result.book.id }) }));
    await act(async () => noteEditor.edit({ text: 'half a thou' }));
    await at(note);
  });
  afterEach(() => act(async () => noteEditor.discard()));

  it('from Go to into the note, also after a jump; and into the search field', async () => {
    await key('KeyG', { ctrlKey: true });
    await at(goTo);
    await press(goTo()!, 'Escape');
    expect(goTo()).toBeNull();
    await at(note);
    await key('KeyG', { ctrlKey: true });
    await at(goTo);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(goTo(), '60');
      goTo()!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(goTo()!, 'Enter');
    expect(mocks.goTo).toHaveBeenCalledOnce();
    await at(note);
    await key('KeyF', { ctrlKey: true });
    await key('KeyG', { ctrlKey: true });
    await at(goTo);
    await press(goTo()!, 'Escape');
    await at(field);
    for (const [where, goesTo] of [['70', note], ['80', text]] as const) {
      // The note goes on until the reader presses the text; from then on a chosen place is one to read.
      if (goesTo === text) window.dispatchEvent(new Event('reader-pointer-down'));
      await act(async () => field()!.focus());
      await key('KeyG', { ctrlKey: true });
      await at(goTo);
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(goTo(), where);
        goTo()!.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await press(goTo()!, 'Enter');
      await at(goesTo);
    }
  });
  it('from a visit with the mouse into the note, but to the text once that was pressed', async () => {
    const button = (name: string) =>
      [...container.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === name)!;
    const click = (el: HTMLElement) =>
      act(async () => {
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 0 }));
        el.focus(); // as the browser does with the press
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      });
    const visits: [string, () => HTMLElement | null, string][] = [
      ['Contents', () => null, 'Contents'],
      ['Search in book', field, 'Sidebar toggle'],
      ['Appearance', () => document.querySelector('[data-themes-root] input'), 'Appearance'],
    ];
    for (const goesTo of [note, text]) {
      if (goesTo === text)
        await act(async () => {
          window.dispatchEvent(new Event('reader-pointer-down'));
          text()!.focus();
        });
      for (const [opens, inside, closes] of visits) {
        await click(button(opens));
        const own = inside();
        if (own) await click(own);
        else await at(goesTo);
        await click(button(closes));
        await at(goesTo);
      }
    }
  });
  it('from the sidebar into the note, which stays as it is', async () => {
    await key('KeyF', { ctrlKey: true });
    await at(field);
    await inField('Escape');
    await at(note);
    // The sidebar was there before the note: Escape is still for where the focus is.
    await key('KeyF', { ctrlKey: true });
    await act(async () => note()!.focus());
    await act(async () => noteEditor.discard());
    await act(async () => noteEditor.open({ row: noteRow('1', { bookId: openExample.result.book.id }) }));
    await act(async () => noteEditor.edit({ text: 'other' }));
    await key('KeyB', { ctrlKey: true });
    expect(document.activeElement!.closest('[data-reader-sidebar]')).not.toBeNull();
    await key('Escape');
    expect(sidebar().getAttribute('data-open')).toBe('false');
    expect(noteEditor.get()).toMatchObject({ text: 'other', asking: false });
    await at(note);
  });
});

it('Contents replaces the search in the sidebar and closes when asked for again; the sidebar button closes either', async () => {
  window.innerWidth = 1280;
  bookWithText();
  await open();
  const shown = () => (sidebar().getAttribute('data-open') === 'true' ? tabNow() : null);
  await key('KeyF', { ctrlKey: true });
  await act(async () => (container.querySelector('.reader-mount') as HTMLElement).focus());
  await key('KeyT');
  expect(shown()).toBe('Contents');
  await act(async () => (container.querySelector('.reader-mount') as HTMLElement).focus());
  await key('KeyT');
  expect(shown()).toBeNull();
  await key('KeyF', { ctrlKey: true });
  await act(async () => button('Sidebar toggle').click());
  expect(shown()).toBeNull();
});

it('a link out of the book asks first, then opens in the browser', async () => {
  bookWithText();
  await open();
  const doc = await loadSection('<p><a href="https://example.org/">out</a></p>');
  await act(async () => doc.querySelector('a')!.click());
  expect(mocks.invoke).not.toHaveBeenCalledWith('open_external_url', expect.anything());
  await act(async () => popup('button', 'Open in browser').click());
  expect(mocks.invoke).toHaveBeenCalledWith('open_external_url', { url: 'https://example.org/' });
  expect(mocks.goTo).not.toHaveBeenCalled();
});

it('the context menu of the text marks the page and opens Contents and Appearance', async () => {
  bookWithText();
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) =>
    command === 'bookmark_add' ? mark('new', 4242) : original(command, args as never));
  await open();
  const doc = await loadSection('<p>some text</p>');
  const choose = async (label: string) => {
    await act(async () =>
      void doc.querySelector('p')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    await act(async () => popup('[role="menuitem"]', label).click());
  };
  await choose('Add bookmark');
  expect(mocks.invoke).toHaveBeenCalledWith('bookmark_add', expect.objectContaining({ locator: mocks.current }));
  await choose('Contents');
  expect(sidebar().getAttribute('data-open')).toBe('true');
  expect(tabNow()).toBe('Contents');
  await choose('Appearance');
  expect(overlays.snapshot().some((o) => o.id === 'reader.appearance')).toBe(true);
});

it('a kept passage that lies open over the text makes way for the sidebar and Appearance, and they for it', async () => {
  window.innerWidth = 480;
  const box = { left: 0, right: 480, top: 0, bottom: 700, width: 480, height: 700, x: 0, y: 0 };
  const rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(box as DOMRect);
  try {
    bookWithText();
    await open();
    const doc = await loadSection('<p>some text</p>');
    doc.getSelection()!.selectAllChildren(doc.querySelector('p')!);
    await act(async () =>
      void doc.querySelector('p')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
    await act(async () => popup('[role="menuitem"]', 'Keep beside the page').click());
    const card = () => container.querySelector('aside[data-floating]');
    const show = () => act(async () => popup('aside button', 'Reference').click());
    expect(card()).toBeNull();
    const text = () => act(async () => surface().focus());
    for (const [code, init] of [['KeyF', { ctrlKey: true }], ['KeyT', {}], ['KeyA', {}]] as const) {
      await show();
      expect(card()).not.toBeNull();
      await text();
      await key(code, init);
      expect(card()).toBeNull();
      await text();
      await key('Escape'); // one is enough
      expect(overlays.snapshot()).toEqual([]);
    }
    await key('KeyT');
    await show();
    expect(card()).not.toBeNull();
    expect(sidebar().getAttribute('data-open')).toBe('false');
  } finally {
    rects.mockRestore();
  }
});

it("a finger's tap that closes the bar lets go of the selected text as well; a long press, which never ends in a click, keeps it", async () => {
  bookWithText();
  await open();
  const doc = await loadSection('<p>some text</p>');
  const { ReaderChrome } = await import('./ReaderChrome');
  const used = (init: Partial<SurfacePress>): SurfacePress => {
    doc.getSelection()!.selectAllChildren(doc.querySelector('p')!);
    const press: SurfacePress = { button: 0, shiftKey: false, touch: true, x: 0, y: 0, consumed: 'click', ...init };
    vi.mocked(ReaderChrome).mock.calls.at(-1)![0].onPressUsed!(press);
    return press;
  };
  const selected = () => doc.getSelection()!.toString();
  const tap = used({});
  expect(selected()).toBe('some text');
  await act(async () => tap.clicked!());
  expect(selected()).toBe('');
  await act(async () => void used({ touch: false }));
  expect(selected()).toBe('');
});

it('what the bar leaves out in a narrow window is in the More menu', async () => {
  const { ReaderChrome } = await import('./ReaderChrome');
  await open();
  const { actions, commands } = vi.mocked(ReaderChrome as unknown as (props: never) => unknown).mock.calls.at(-1)![0] as unknown as {
    actions: React.ReactNode;
    commands: { label?: string }[];
  };
  const bar = document.createElement('div');
  const barRoot = createRoot(bar);
  await act(async () => barRoot.render(actions));
  const hidden = [...bar.querySelectorAll('[data-in-more]')].map((b) => b.getAttribute('aria-label'));
  await act(async () => barRoot.unmount());
  expect(hidden).toEqual(['Search in book', 'Appearance']);
  expect(commands.map((c) => c.label)).toEqual(expect.arrayContaining(hidden));
});

it('the Appearance button says that a theme is being edited, also while the panel is closed', async () => {
  await open();
  const { ReaderChrome } = await import('./ReaderChrome');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const marked = () => {
    const bar = document.createElement('div');
    bar.innerHTML = renderToStaticMarkup(vi.mocked(ReaderChrome).mock.calls.at(-1)![0].actions);
    return bar.querySelector('[data-in-use]')?.getAttribute('aria-label');
  };
  expect(marked()).toBeUndefined();
  let id = '';
  await act(async () => {
    id = useSettings.getState().saveAsPreset('Evening');
    useSettings.getState().startEdit(id);
  });
  expect(marked()).toBe('Appearance: editing “Evening”');
  await act(async () => void useSettings.getState().cancelEdit());
  expect(marked()).toBeUndefined();
  await act(async () => void useSettings.getState().deletePreset(id));
});
