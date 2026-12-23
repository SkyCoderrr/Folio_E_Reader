// @vitest-environment jsdom
import { act, createElement } from 'react';
import { expect, it, vi } from 'vitest';
import txtExample from '../../../contract/examples/txt_prepare.json';
import openExample from '../../../contract/examples/book_open.json';
import type { BookRecord } from '@contract/types';
import type { Locator } from '@contract/types';
import { useSettings } from '../../state/settingsStore';
import { mergePatch } from '../../state/appearance';
import type { SettingsPatch } from '@contract/types';
import defaults from '../../../contract/settings.defaults.json';
import { ReaderView } from './ReaderView';
import type { RendererEventMap } from '../../engine/renderers/Renderer';
import { createRenderer } from '../../engine/renderers/createRenderer';
import { epubSource } from '../../engine/book/epubSource';
import { overlays } from '../../state/overlayStore';
import { mocks } from './readerViewMocks';
import { root, container, saveRef, back, quit, disk, open, key, emit, button, controlledFrames, relocate, chars, holding, writeDisk } from './readerViewHarness';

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

it('flushes the old renderer position before a layout switch without waiting for debounce', async () => {
  await open();
  mocks.invoke.mockClear();
  await act(async () => useSettings.getState().setReader({ reader: { flow: 'paged' } }));
  expect(mocks.invoke).toHaveBeenCalledWith('position_save', {
    bookId: openExample.result.book.id,
    locator: mocks.current,
    read: false,
  });
  expect(mocks.mount.mock.calls.at(-1)?.[3]).toEqual(mocks.current);
});

/** What was written: how far, and whether the reader read on to it. */
const places = () =>
  mocks.invoke.mock.calls.flatMap(([name, args]) => (name === 'position_save' ? [[args.locator.progress, args.read]] : []));
const save = () => act(async () => saveRef.current!());

it('only reading on counts as reading, not being taken somewhere, turning back or a new layout', async () => {
  await open();
  const saved = async (progress: number, reason: RendererEventMap['relocate']['reason']) => {
    mocks.invoke.mockClear();
    await relocate({ charOffset: progress * 10_000, progress }, reason);
    await save();
    return places();
  };
  expect(await saved(0.3, 'mount')).toEqual([[0.3, false]]);
  expect(await saved(0.31, 'scroll')).toEqual([[0.31, true]]);
  expect(await saved(0.3, 'scroll')).toEqual([[0.3, false]]);
  expect(await saved(0.5, 'goto')).toEqual([[0.5, false]]);
  expect(await saved(0.52, 'style')).toEqual([[0.52, false]]);
  expect(await saved(1, 'resize')).toEqual([[1, false]]); // a taller window shows the end
  await saved(0.9, 'goto');
  // Ctrl+End glides there when it is close by, and that is reported as scrolling.
  await key('End', { ctrlKey: true });
  expect(await saved(1, 'scroll')).toEqual([[1, false]]);
  await saved(0.9, 'goto');
  expect(await saved(1, 'scroll')).toEqual([[1, true]]);
});

it('what is still moving is reported before the place is saved', async () => {
  await open();
  await relocate({ charOffset: 5000, progress: 0.5 }, 'goto');
  await save();
  const at = { ...mocks.current, charOffset: 5100, progress: 0.51 };
  mocks.getLocator.mockReturnValue(at);
  mocks.settle.mockImplementationOnce(() => emit('relocate', { locator: at, reason: 'scroll' }));
  mocks.invoke.mockClear();
  await save();
  expect(places()).toEqual([[0.51, true]]);
});

it('the end that was read to is saved as such, however soon the reader goes back to the start', async () => {
  await open();
  await relocate({ charOffset: 9000, progress: 0.9 }, 'goto');
  await save();
  mocks.invoke.mockClear();
  await relocate({ charOffset: 10_000, progress: 1 });
  await relocate({ charOffset: 0, progress: 0 }, 'goto');
  await save();
  expect(places()).toEqual([[1, true], [0, false]]);
});

it('a last chapter that was jumped to is read once more is asked for at its end', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  await open();
  await relocate({ charOffset: 10_000, progress: 1 }, 'goto');
  await save();
  now = 1000;
  await act(async () => emit('pastEnd', null));
  await save();
  expect(places().slice(-2)).toEqual([[1, false], [1, true]]);
});

it('opens TXT through txt_prepare and keeps the global offset when encoding changes', async () => {
  const initial = {
    bookId: 'txt',
    encoding: 'utf-8',
    detectedEncoding: 'utf-8',
    lang: 'zh-Hans',
    totalChars: 100,
    sections: [{ index: 0, title: 'Chapter', path: 'cache.html', startChar: 0, chars: 100 }],
  };
  let prepared = 0;
  const at = { ...mocks.current, globalCharOffset: 73 };
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === 'settings_get') return structuredClone(disk);
      if (command === 'book_open') return openExample.result;
    if (command === 'position_get') return at;
    if (command === 'txt_prepare')
      return prepared++ === 0
        ? initial
        : {
            ...initial,
            encoding: 'gb18030',
            sections: [
              { ...initial.sections[0], chars: 50 },
              { ...initial.sections[0], index: 1, startChar: 50, chars: 50 },
            ],
          };
    if (command === 'txt_prefs_set') return { encoding: 'gb18030' };
    return null;
  });
  mocks.getLocator.mockReturnValue(at);
  await act(async () =>
    root.render(
      createElement(ReaderView, {
        book: { ...openExample.result.book, format: 'txt' } as BookRecord,
        onBack: back,
        onQuit: quit,
        saveRef,
      }),
    ),
  );
  window.innerWidth = 1280; // the sidebar beside the text, where it stays open after a click
  expect(epubSource).not.toHaveBeenCalled();
  expect(mocks.invoke).toHaveBeenCalledWith('txt_prepare', { bookId: openExample.result.book.id });
  expect(mocks.mount.mock.calls[0]?.[1]).toMatchObject({ format: 'txt' });
  expect(mocks.mount.mock.calls[0]?.[3]).toEqual(at);
  await key('KeyT');
  await act(async () => emit('relocate', { locator: at, reason: 'mount' }));
  expect(container.querySelector('[aria-current="true"]')?.textContent).toMatch(/^Chapter/);
  await act(async () => (container.querySelector('[role="treeitem"]') as HTMLElement).click());
  expect(mocks.goTo).toHaveBeenCalledWith({ href: 's0.html' });
  expect(mocks.mount.mock.calls[0]?.[2]).toMatchObject({
    css: expect.stringContaining('text-indent: 2em'),
  });
  const button = (label: string) =>
    [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
  await act(async () => button('Text encoding…').click());
  await act(async () => button('Pick test encoding').click());
  expect(mocks.invoke).toHaveBeenCalledWith('txt_prefs_set', {
    bookId: openExample.result.book.id,
    patch: { encoding: 'gb18030' },
  });
  expect(mocks.mount).toHaveBeenCalledTimes(2);
  expect(mocks.mount.mock.calls[1]?.[3]).toEqual(at);
  const bridge = vi.mocked(createRenderer).mock.calls.at(-1)?.[1]?.locatorBridge;
  expect(bridge?.fromGlobalCharOffset?.(73)).toEqual({ sectionIndex: 1, charOffset: 23 });
  expect(container.querySelectorAll('[role="treeitem"]')).toHaveLength(2);
  await act(async () =>
    (container.querySelectorAll('[role="treeitem"]')[1] as HTMLElement).click(),
  );
  expect(mocks.goTo).toHaveBeenCalledWith({ href: 's1.html' });
});
it('wires page/edge keys and font sizing to the public renderer API', async () => {
  await open();
  await key('PageDown');
  await key('End');
  await key('Home', { ctrlKey: true });
  expect(mocks.page).toHaveBeenCalledWith(1);
  expect(mocks.chapterEnd).toHaveBeenCalledWith({ index: 1, href: null }, null); // the last chapter
  expect(mocks.edge).toHaveBeenCalledWith(0, 'start');
  await key('End', { ctrlKey: true });
  expect(mocks.edge).toHaveBeenCalledWith(1, 'end');
  await key('Equal', { ctrlKey: true });
  expect(mocks.setStyle.mock.calls.at(-1)?.[0]).toMatchObject({ fontSizePx: 21 });
  await key('Digit0', { ctrlKey: true });
  expect(mocks.setStyle.mock.calls.at(-1)?.[0]).toMatchObject({ fontSizePx: 20 });
});
it('defaults to one page and toggles twice with the locator and source preserved', async () => {
  await open();
  expect(createRenderer).toHaveBeenCalledWith(
    { flow: 'scroll', pagesPerView: 1 },
    expect.objectContaining({ pageOverlapLines: defaults.scroll.pageOverlapLines }),
  );
  await key('Equal', { ctrlKey: true });
  for (const pagesPerView of [2, 1]) {
    await key('KeyD');
    expect(createRenderer).toHaveBeenLastCalledWith(
      { flow: 'scroll', pagesPerView },
      expect.any(Object),
    );
    expect(mocks.mount.mock.calls.at(-1)?.[3]).toEqual(mocks.current);
    expect(mocks.mount.mock.calls.at(-1)?.[1]).toBe(mocks.mount.mock.calls[0]?.[1]);
    expect(mocks.mount.mock.calls.at(-1)?.[2]).toMatchObject({ fontSizePx: 21, pageGapPx: 48 });
    expect(useSettings.getState().settings.reader.pagesPerView).toBe(pagesPerView);
  }
  expect(mocks.sourceDestroy).not.toHaveBeenCalled();
  expect(mocks.destroy).toHaveBeenCalledTimes(2);
  expect(mocks.unsubscribe).toHaveBeenCalledTimes(12); // relocate, load, layout, retry, pastEnd, spread per replaced renderer
  expect(mocks.scroller).toHaveBeenCalledTimes(3);
  const created = vi.mocked(createRenderer).mock.results;
  expect(mocks.scroller.mock.calls[1]?.[0]).toBe(created[1]?.value.renderer);
  expect(mocks.scroller.mock.calls[2]?.[0]).toBe(created[2]?.value.renderer);
  const order = (mock: { mock: { invocationCallOrder: number[] } }, index = 0) =>
    mock.mock.invocationCallOrder[index]!;
  expect(order(mocks.stop)).toBeLessThan(order(mocks.getLocator));
  expect(order(mocks.getLocator)).toBeLessThan(order(mocks.unsubscribe));
  expect(order(mocks.unsubscribe)).toBeLessThan(order(mocks.destroy));
  expect(order(mocks.destroy)).toBeLessThan(order(vi.mocked(createRenderer), 1));
  expect(order(vi.mocked(createRenderer), 1)).toBeLessThan(order(mocks.mount, 1));
  expect(order(mocks.mount, 1)).toBeLessThan(order(mocks.scroller, 1));
});
it.each([
  ['KeyD', { flow: 'scroll', pagesPerView: 1 }],
  ['KeyM', { flow: 'scroll', pagesPerView: 1 }],
])('%s pressed again while the pages are being made leads back to where it started', async (code, start) => {
  await open();
  let mounted!: () => void;
  mocks.mount.mockImplementationOnce(() => new Promise((resolve) => (mounted = resolve)));
  await key(code);
  expect(createRenderer).toHaveBeenCalledTimes(2);
  await key(code);
  await act(async () => mounted());
  expect(createRenderer).toHaveBeenLastCalledWith(start, expect.any(Object));
  expect(useSettings.getState().settings.reader).toMatchObject(start);
});
it('keeps the number of pages across reader openings', async () => {
  await open();
  expect(createRenderer).toHaveBeenLastCalledWith(
    { flow: 'scroll', pagesPerView: 1 },
    expect.any(Object),
  );
  await key('KeyD');
  await act(async () => root.render(null));
  await open();
  expect(createRenderer).toHaveBeenLastCalledWith(
    { flow: 'scroll', pagesPerView: 2 },
    expect.any(Object),
  );
});

it('previews store appearance changes without remounting and resets to the active preset', async () => {
  await open();
  await act(async () => {
    useSettings.getState().patchStyle({ font: { size: 25 }, text: { lineHeight: 2 } });
    useSettings.getState().saveAsPreset('Reader test');
    useSettings.getState().patchStyle({ font: { size: 30 } });
  });
  expect(mocks.setStyle.mock.calls.at(-1)?.[0]).toMatchObject({ fontSizePx: 30 });
  expect(mocks.mount).toHaveBeenCalledTimes(1);
  expect(mocks.destroy).not.toHaveBeenCalled();
  await key('Digit0', { ctrlKey: true });
  expect(mocks.setStyle.mock.calls.at(-1)?.[0]).toMatchObject({ fontSizePx: 25 });
  await saveRef.current?.();
  expect(mocks.saved).toEqual(mocks.current);
});
it('applies style edits made while a replacement renderer is mounting', async () => {
  await open();
  let mounted!: () => void;
  mocks.mount.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        mounted = resolve;
      }),
  );
  await key('KeyD');
  await act(async () => useSettings.getState().patchStyle({ font: { size: 31 } }));
  await act(async () => mounted());
  expect(mocks.setStyle.mock.calls.at(-1)?.[0]).toMatchObject({ fontSizePx: 31 });
  expect(mocks.mount).toHaveBeenCalledTimes(2);
  expect(mocks.getLocator).toHaveBeenCalled();
});
it('toggles flow with M in one-page view only, and updates the spread threshold live', async () => {
  await open();
  expect(createRenderer).toHaveBeenCalledWith(
    { flow: 'scroll', pagesPerView: 1 },
    expect.objectContaining({ minSpreadWidthPx: defaults.layout.minSpreadWidthPx }),
  );
  await key('KeyD');
  // Two pages always turn: M says so, and changes and remounts nothing.
  vi.mocked(createRenderer).mockClear();
  await key('KeyM');
  expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('Two pages always turn like a book.'), expect.anything());
  expect(useSettings.getState().settings.reader.flow).toBe('scroll');
  // The same choice made in Settings with an older version: the same renderer stays.
  await act(async () => useSettings.getState().setReader({ reader: { flow: 'paged' } }));
  await act(async () => useSettings.getState().setReader({ reader: { flow: 'scroll' } }));
  expect(createRenderer).not.toHaveBeenCalled();
  await key('KeyD');
  for (const flow of ['paged', 'scroll']) {
    await key('KeyM');
    expect(createRenderer).toHaveBeenLastCalledWith({ flow, pagesPerView: 1 }, expect.any(Object));
    expect(mocks.mount.mock.calls.at(-1)?.[3]).toEqual(mocks.current);
  }
  await key('KeyD');
  const mounts = mocks.mount.mock.calls.length;
  await act(async () => useSettings.getState().setReader({ layout: { minSpreadWidthPx: 1100 } }));
  expect(mocks.minSpread).toHaveBeenLastCalledWith(1100);
  expect(mocks.mount).toHaveBeenCalledTimes(mounts);
  await act(async () => emit('spread', { pagesPerView: 1, requested: 2 }));
  expect(container.querySelector('[data-layout]')?.textContent).toBe('scroll:1');
  await act(async () => emit('spread', { pagesPerView: 2, requested: 2 }));
  expect(container.querySelector('[data-layout]')?.textContent).toBe('scroll:2');
});

it('persists reader Appearance UI edits and applies style to the existing renderer', async () => {
  await open();
  await key('KeyA');
  expect(container.querySelector('aside[aria-label="Appearance"]')?.getAttribute('data-open')).toBe(
    'true',
  );
  const input = container.querySelector('input[aria-label="Text size value"]') as HTMLInputElement;
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '28');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.blur();
  });
  expect(mocks.setStyle.mock.calls.at(-1)?.[0]).toMatchObject({ fontSizePx: 28 });
  await act(async () => useSettings.getState().flush());
  expect(disk.styleOverrides.font?.size).toBe(28);
  const mounts = mocks.mount.mock.calls.length;
  await act(async () => button('Sepia').click());
  // The built-in themes change the colours only: the text size just chosen stays.
  expect(mocks.setStyle.mock.calls.at(-1)?.[0]).toMatchObject({ fontSizePx: 28, background: '#F3EAD7' });
  expect(mocks.mount).toHaveBeenCalledTimes(mounts);
  await act(async () => useSettings.getState().flush());
  expect(disk.activePresetId).toBe('builtin.sepia');
});

it('feeds persisted key rebindings and scrolling settings live to the router and scroller', async () => {
  await open();
  await act(async () =>
    useSettings.getState().patch({
      keybindings: { 'page.next': ['J'] },
      scroll: { arrowSpeed: 1500, stopDecelMs: 200, pageOverlapLines: 4 },
    }),
  );
  expect(mocks.scrollerSettings).toHaveBeenLastCalledWith(
    expect.objectContaining({ arrowSpeed: 1500, stopDecelMs: 200 }),
  );
  expect(mocks.overlap).toHaveBeenLastCalledWith(4);
  await key('PageDown');
  expect(mocks.page).not.toHaveBeenCalled();
  await key('KeyJ');
  expect(mocks.page).toHaveBeenCalledWith(1);
  await act(async () => useSettings.getState().flush());
  expect(disk.keybindings['page.next']).toEqual(['J']);
});
it('the auto-scroll controls fade while it runs, and stay while it is paused or they are in use', async () => {
  controlledFrames();
  await open();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const pill = () => container.querySelector('[aria-label="Auto-scroll controls"]');
  const later = () => act(async () => void vi.advanceTimersByTime(5000));
  try {
    await key('KeyS');
    expect(pill()).not.toBeNull();
    await later();
    expect(pill()).toBeNull();
    await act(async () => void window.dispatchEvent(new MouseEvent('pointermove', { screenX: 9, screenY: 9 })));
    await act(async () => pill()!.querySelector<HTMLElement>('button')!.focus());
    await later();
    expect(pill()).not.toBeNull(); // focused
    await act(async () => pill()!.querySelector<HTMLElement>('[aria-label="Pause"]')!.click());
    await act(async () => container.querySelector<HTMLElement>('.reader-mount')!.focus());
    await later();
    expect(pill()?.textContent).toContain('Paused');
    await act(async () => pill()!.querySelector<HTMLElement>('[aria-label="Stop auto-scroll"]')!.click());
    expect(pill()).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
it('wires S/Space and speed keys, persists globally, and keeps page Space when off', async () => {
  const frame = controlledFrames();
  await open();
  await key('Space');
  expect(mocks.page).toHaveBeenLastCalledWith(1);
  mocks.page.mockClear();
  await key('KeyS');
  await frame(1000);
  expect(mocks.scrollBy).toHaveBeenLastCalledWith(40);
  await key('Space');
  await frame(1000);
  expect(mocks.scrollBy).toHaveBeenCalledTimes(1);
  expect(mocks.page).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Paused');
  await key('Equal');
  expect(useSettings.getState().settings.autoscroll.speed).toBe(44);
  await act(async () => useSettings.getState().flush());
  expect(mocks.invoke).toHaveBeenCalledWith('settings_patch', {
    patch: { autoscroll: { speed: 44 } },
  });
  await key('Space');
  await frame(1000);
  expect(mocks.scrollBy).toHaveBeenLastCalledWith(44);
  await key('KeyS');
  await frame(1000);
  expect(mocks.scrollBy).toHaveBeenCalledTimes(2);
});
it.each([
  'wheel',
  'iframe',
  'pointer',
  'boss',
  'blur',
  'panel',
  'dialog',
  'menu',
  'navigation',
  'unbound key',
  'visibility',
])('pauses auto-scroll on %s', async (reason) => {
  const frame = controlledFrames();
  await open();
  await key('KeyS');
  await frame(1000);
  mocks.scrollBy.mockClear();
  await act(async () => {
    if (reason === 'wheel') window.dispatchEvent(new WheelEvent('wheel', { deltaY: 1 }));
    if (reason === 'iframe')
      container
        .querySelector('.reader-mount')!
        .dispatchEvent(new CustomEvent('reader-manual-input', { bubbles: true, detail: new Event('pointerdown') }));
    if (reason === 'pointer')
      container
        .querySelector('.reader-mount')!
        .dispatchEvent(new Event('pointerdown', { bubbles: true }));
    if (reason === 'boss') mocks.listeners.get('boss://hidden')?.();
    if (reason === 'visibility') {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
    }
    if (reason === 'blur') {
      vi.spyOn(document, 'hasFocus').mockReturnValue(false);
      window.dispatchEvent(new Event('blur'));
    }
    // A Base UI menu / dialog registers itself in the overlay store while open.
    if (reason === 'dialog' || reason === 'menu') overlays.open({ id: reason, kind: 'modal' });
  });
  if (reason === 'panel') await key('KeyT');
  if (reason === 'navigation') await key('PageDown');
  if (reason === 'unbound key') await key('KeyZ');
  await frame(1000);
  expect(mocks.scrollBy).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Paused');
  await key('Space');
  // A menu/dialog owns the keyboard; a non-modal panel does not (G0: Space resumes there).
  if (reason === 'dialog' || reason === 'menu') {
    await frame(1000);
    expect(mocks.scrollBy).not.toHaveBeenCalled();
  }
});
it('honours pauseOnBlur=false, but the pause bus still pauses', async () => {
  const frame = controlledFrames();
  await open();
  await act(async () => useSettings.getState().patch({ autoscroll: { pauseOnBlur: false } }));
  await key('KeyS');
  await act(async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
  });
  await frame(1000);
  expect(mocks.scrollBy).toHaveBeenCalledWith(40);
  await act(async () => mocks.listeners.get('boss://hidden')?.());
  mocks.scrollBy.mockClear();
  await frame(1000);
  expect(mocks.scrollBy).not.toHaveBeenCalled();
});
it('hides the status pill after 1.5 seconds and shows it again on speed change', async () => {
  controlledFrames();
  await open();
  // Not the frames: jsdom would never give one again, and Base UI waits for one to set the focus.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await key('KeyS');
    expect(container.textContent).toContain('Auto-scroll');
    await act(async () => vi.advanceTimersByTime(1500));
    expect(container.textContent).not.toContain('Auto-scroll');
    await key('Equal');
    expect(container.textContent).toContain('44 px/s');
    await key('KeyS');
  } finally {
    vi.useRealTimers();
  }
});

it('uses reduced-motion line steps and updates the preference at runtime', async () => {
  const frame = controlledFrames();
  let changed: (() => void) | undefined;
  const query = {
    matches: true,
    addEventListener: (_: string, cb: () => void) => {
      changed = cb;
    },
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal('matchMedia', () => query);
  await open();
  await key('KeyS');
  await frame(400);
  expect(mocks.scrollBy).not.toHaveBeenCalled();
  await frame(600);
  expect(mocks.scrollBy).toHaveBeenCalledWith(35);
  query.matches = false;
  await act(async () => changed?.());
  await frame(100);
  expect(mocks.scrollBy).toHaveBeenLastCalledWith(4);
});
it('uses paced page turns in paged mode and is over at the end of the book', async () => {
  const frame = controlledFrames();
  disk.reader.flow = 'paged';
  disk.autoscroll.speed = 400;
  await open();
  await key('KeyS');
  await frame(1990);
  expect(mocks.page).not.toHaveBeenCalled();
  await frame(20);
  expect(mocks.page).toHaveBeenCalledWith(1);
  expect(mocks.scrollBy).not.toHaveBeenCalled();
  mocks.atEnd = true;
  await frame(16);
  expect(container.querySelector('[aria-label="Auto-scroll controls"]')).toBeNull();
  mocks.page.mockClear();
  await frame(2000);
  expect(mocks.page).not.toHaveBeenCalled();
  await key('Space'); // the reader's again: it asks for the end panel
  expect(mocks.page).toHaveBeenCalledWith(1);
});
it('Ctrl+D marks the place in passing: auto-scroll goes on', async () => {
  const frame = controlledFrames();
  await open();
  await key('KeyS');
  await key('KeyD', { ctrlKey: true });
  expect(mocks.invoke).toHaveBeenCalledWith('bookmark_add', expect.anything());
  await frame(1000);
  expect(mocks.scrollBy).toHaveBeenLastCalledWith(40);
});
it('H keeps the bars for every book and after a restart, and a screen is then what is left between them', async () => {
  const { ReaderChrome } = await import('./ReaderChrome');
  const pinned = () => vi.mocked(ReaderChrome).mock.calls.at(-1)![0].pinned;
  const barsStay = () => vi.mocked(createRenderer).mock.calls.at(-1)![1]!.barsStay!();
  await open();
  expect([pinned(), barsStay()]).toEqual([false, false]);
  await key('KeyH');
  expect([pinned(), barsStay()]).toEqual([true, true]);
  await act(async () => useSettings.getState().flush());
  expect(disk.chrome.pinned).toBe(true);
  await act(async () => root.render(null));
  useSettings.setState({ loaded: false });
  await open();
  expect([pinned(), barsStay()]).toEqual([true, true]);
  await key('KeyH');
  expect([pinned(), barsStay()]).toEqual([false, false]);
  await key('KeyT');
  expect(barsStay()).toBe(true); // they stay with an open panel too
});

it('pages leave room for the bars that H keeps, and not for those that an open panel keeps', async () => {
  disk.reader.flow = 'paged';
  disk.chrome.pinned = true;
  await open();
  expect(vi.mocked(createRenderer).mock.calls.at(-1)![1]).toMatchObject({ barsKept: true });
  await key('KeyH');
  expect(mocks.barsKept).toHaveBeenLastCalledWith(false);
  mocks.barsKept.mockClear();
  await key('KeyT');
  expect(mocks.barsKept).not.toHaveBeenCalledWith(true);
  await key('KeyH');
  expect(mocks.barsKept).toHaveBeenLastCalledWith(true);
});

it('preserves the locator after four PageDowns across M and two-page switches', async () => {
  await open();
  const original = { ...mocks.current };
  mocks.page.mockImplementation(() => {
    mocks.current = {
      ...mocks.current,
      charOffset: mocks.current.charOffset + 800,
      progress: mocks.current.progress + 0.01,
      snippet: 'advanced text',
    };
  });
  try {
    for (let i = 0; i < 4; i++) await key('PageDown');
    const at = { ...mocks.current };
    for (const code of ['KeyM', 'KeyD', 'KeyM', 'KeyD']) {
      await key(code);
      expect(mocks.mount.mock.calls.at(-1)?.[3]).toEqual(at);
    }
  } finally {
    mocks.current = original;
    mocks.page.mockReset();
  }
});

it('saves active auto-scroll on boss hide beyond the idle timeout and excludes hidden time', async () => {
  let now = 1000000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  controlledFrames();
  await open();
  await key('KeyS');
  now += 240000;
  await act(async () => mocks.listeners.get('boss://hidden')?.());
  const saves = () => mocks.invoke.mock.calls.filter(([c]) => c === 'stats_session_save');
  expect(saves()[0]?.[1]).toMatchObject({
    session: { bookId: openExample.result.book.id, activeMs: 240000 },
  });
  now += 120000;
  await act(async () => saveRef.current?.());
  expect(saves()).toHaveLength(1);
});

it('flushes the session through the idle timer without counting the idle tail', async () => {
  vi.useFakeTimers();
  try {
    await open();
    await act(async () => vi.advanceTimersByTimeAsync(181000));
    const saves = mocks.invoke.mock.calls.filter(([c]) => c === 'stats_session_save');
    expect(saves).toHaveLength(1);
    expect(saves[0]?.[1]).toMatchObject({ session: { activeMs: 180000 } });
    await act(async () => vi.advanceTimersByTimeAsync(60000));
    expect(mocks.invoke.mock.calls.filter(([c]) => c === 'stats_session_save')).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});
it('Escape stops auto-scroll, running or paused, after an open panel and before full screen', async () => {
  controlledFrames();
  await open();
  await key('F11');
  for (const paused of [false, true]) {
    await key('KeyS');
    await key('KeyA');
    if (paused) await key('Space');
    await key('Escape');
    expect(overlays.has('panel')).toBe(false);
    expect(container.querySelector('[aria-label="Auto-scroll controls"]')).not.toBeNull();
    await key('Escape');
    expect(container.querySelector('[aria-label="Auto-scroll controls"]')).toBeNull();
    expect(mocks.window?.fullscreen).toBe(true);
  }
  await key('Escape');
  expect(mocks.window?.fullscreen).toBe(false);
});
it('takes the TXT position again after txt_prepare, which moves it to new pages', async () => {
  const original = mocks.invoke.getMockImplementation()!;
  const at = (n: number) => ({ ...mocks.current, charOffset: n, globalCharOffset: n });
  let saved = at(1);
  let marks: unknown[] = [];
  mocks.invoke.mockImplementation(async (command: string, args: never) => {
    if (command === 'position_get') return saved;
    if (command === 'position_save') return null;
    if (command === 'bookmarks_list') return marks;
    if (command === 'txt_prepare') {
      saved = at(saved.charOffset + 10);
      return txtExample.result;
    }
    if (command === 'txt_prefs_set') return { encoding: 'gb18030' };
    return original(command, args);
  });
  await act(async () =>
    root.render(
      createElement(ReaderView, {
        book: { ...openExample.result.book, format: 'txt' } as BookRecord,
        onBack: back,
        onQuit: quit,
        saveRef,
      }),
    ),
  );
  expect(mocks.mount.mock.calls[0]![3]).toEqual(at(11));
  // The read marks move too, so they are read again.
  const readAgain = () => {
    const commands = mocks.invoke.mock.calls.map(([command]) => command);
    return commands.lastIndexOf('chapters_read_get') > commands.lastIndexOf('txt_prepare');
  };
  expect(readAgain()).toBe(true);
  const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
  const resplit = async () => {
    await act(async () => button('Text encoding…').click());
    await act(async () => button('Pick test encoding').click());
  };
  mocks.getLocator.mockReturnValue(at(11));
  marks = [{ id: '7', bookId: 'txt', locator: at(5), progress: 0.1, chapterTitle: 'Moved', snippet: null, createdAt: 1 }];
  await resplit();
  expect(mocks.mount.mock.calls[1]![3]).toEqual(at(21));
  expect(mocks.invoke.mock.calls.filter(([c]) => c === 'bookmarks_list')).toHaveLength(2);
  expect(readAgain()).toBe(true);
  // Reading that went on meanwhile wins over the saved place.
  mocks.getLocator.mockReturnValueOnce(at(21)).mockReturnValueOnce(at(21)).mockReturnValue(at(40));
  await resplit();
  expect(mocks.mount.mock.calls[2]![3]).toEqual(at(40));
});
it('one transition queue: a layout swap waits for a running TXT re-split, then remounts once', async () => {
  const initial = txtExample.result;
  let release!: () => void;
  let prepared = 0;
  mocks.invoke.mockImplementation(async (command: string, args: { patch?: object }) => {
    if (command === 'settings_get') return structuredClone(disk);
    if (command === 'settings_patch')
      return structuredClone(writeDisk(mergePatch(disk, args.patch as SettingsPatch)));
      if (command === 'book_open') return openExample.result;
    if (command === 'position_get') return mocks.current;
    if (command === 'txt_prepare') return initial;
    if (command === 'txt_prefs_set') {
      if (!Object.keys(args.patch!).length) return { encoding: 'auto' }; // only reads them
      prepared++;
      await new Promise<void>((resolve) => (release = resolve));
      return { encoding: 'gb18030' };
    }
    return null;
  });
  await act(async () =>
    root.render(
      createElement(ReaderView, {
        book: { ...openExample.result.book, format: 'txt' } as BookRecord,
        onBack: back,
        onQuit: quit,
        saveRef,
      }),
    ),
  );
  const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
  await act(async () => button('Text encoding…').click());
  await act(async () => button('Pick test encoding').click());
  expect(prepared).toBe(1);
  await key('KeyD'); // layout swap while the re-split is preparing (the dialog is a test stub here)
  await key('KeyD');
  await key('KeyD');
  expect(mocks.mount).toHaveBeenCalledTimes(1); // nothing remounted in between
  await act(async () => release());
  // The re-split's mount already reads the final layout (two pages); the queued swaps find
  // nothing left to do: one remount in total, never two renderers at once.
  expect(mocks.mount).toHaveBeenCalledTimes(2);
  expect(vi.mocked(createRenderer).mock.calls.map(([layout]) => layout.pagesPerView)).toEqual([1, 2]);
  expect(mocks.destroy).toHaveBeenCalledTimes(1);
});

/** A TXT in the reader, cut anew: `sections` are the starts of its chapters from the second time on. */
const recutTxt = async (starts: number[]) => {
  const original = mocks.invoke.getMockImplementation()!;
  const { sections: [first] } = txtExample.result;
  const cut = (at: number[]) => ({ ...txtExample.result, totalChars: 9000, sections: at.map((startChar, index) =>
    ({ ...first, index, title: `Chapter ${startChar}`, startChar, chars: (at[index + 1] ?? 9000) - startChar })) });
  let prepared = 0;
  mocks.invoke.mockImplementation(async (command: string, args: never) =>
    command === 'txt_prepare' ? cut(prepared++ ? starts : [0, 4000]) : original(command, args));
  mocks.current = { ...mocks.current, sectionIndex: 0, charOffset: 100, globalCharOffset: 100 };
  await act(async () => root.render(createElement(ReaderView, {
    book: { ...openExample.result.book, format: 'txt' } as BookRecord, onBack: back, onQuit: quit, saveRef,
  })));
};
it('a chapter that was still loading when a TXT was cut anew is gone to on the new pages', async () => {
  await recutTxt([0, 1000, 4000]);
  mocks.goTo.mockImplementationOnce(() => new Promise(() => undefined));
  await key('KeyT');
  await act(async () => container.querySelectorAll<HTMLElement>('[role="treeitem"]')[1]!.click());
  expect(mocks.goTo).toHaveBeenLastCalledWith({ href: 's1.html' });
  await act(async () => useSettings.getState().patch({ txt: { headingMaxChars: 20 } }));
  expect(mocks.mount).toHaveBeenCalledTimes(2);
  expect(mocks.goTo).toHaveBeenCalledTimes(2);
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ globalCharOffset: 4000 }));
});
it('Ctrl+Home while the pages of another layout are being made goes there once they are up', async () => {
  await open();
  let up!: () => void;
  mocks.mount.mockImplementationOnce(() => new Promise<void>((resolve) => (up = resolve)));
  await key('KeyD');
  await key('Home', { ctrlKey: true });
  expect(mocks.edge).not.toHaveBeenCalled();
  await act(async () => up());
  expect(mocks.edge).toHaveBeenCalledExactlyOnceWith(0, 'start');
});

it('shows the fatal panel when a layout remount fails after teardown', async () => {
  await open();
  mocks.mount.mockRejectedValueOnce({ code: 'IO_ERROR', message: 'private mount detail' });
  await key('KeyD');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('A file could not be read or written.');
  expect(container.textContent).not.toContain('private mount detail');
  expect(mocks.toast.error).not.toHaveBeenCalled();
});
it('hands the theme of the open book to the interface as it changes, and marks the page in its readable accent', async () => {
  await open();
  const { ReaderChrome } = await import('./ReaderChrome');
  const theme = () => vi.mocked(ReaderChrome).mock.calls.at(-1)![0].theme;
  await act(async () => useSettings.getState().patchStyle({ colors: { background: '#FFFFFF', text: '#101010', accent: '#FFFF00' } }));
  expect(theme()).toMatchObject({ background: '#FFFFFF', text: '#101010', accent: '#FFFF00' });
  await act(async () => useSettings.getState().patchStyle({ colors: { background: '#101010' } }));
  expect(theme()).toMatchObject({ background: '#101010' });
  const layer = container.querySelector<HTMLElement>('[data-bookmark-marks]')!;
  expect(layer.style.getPropertyValue('--accent')).toBe('var(--page-accent)');
  expect(layer.parentElement?.style.getPropertyValue('--accent')).toBe('');
  expect(container.querySelector<HTMLElement>('.reader-mount')?.style.getPropertyValue('--accent')).toBe('');
});
it('keeps chrome callbacks, command entries and footer stable on unchanged reading data', async () => {
  const { ReaderChrome } = await import('./ReaderChrome');
  const chrome = vi.mocked(ReaderChrome);
  await open();
  await act(async () => emit('relocate', { locator: { ...mocks.current }, reason: 'scroll' }));
  const before = chrome.mock.calls.at(-1)![0];
  await act(async () => emit('relocate', { locator: { ...mocks.current }, reason: 'scroll' }));
  const after = chrome.mock.calls.at(-1)![0];
  for (const prop of ['onPressUsed', 'footer', 'commands'] as const)
    expect(after[prop]).toBe(before[prop]);
});

it('Home and End keep to the chapter of the contents, not to its file', async () => {
  await open();
  await relocate({ sectionIndex: 0, charOffset: 50, progress: 0.1 });
  mocks.edge.mockClear();
  await key('End');
  expect(mocks.chapterEnd).toHaveBeenCalledWith({ index: 0, href: null }, { index: 1, href: null });
  await key('Home');
  expect(mocks.edge).toHaveBeenCalledExactlyOnceWith(0, 'start');
});
it('a layout switch keeps the page the reader went on to while the place was being saved', async () => {
  await open();
  await relocate(chars(1000));
  const release = holding('position_save', true);
  await key('KeyM');
  await relocate(chars(3000));
  await release();
  expect(mocks.mount).toHaveBeenCalledTimes(2);
  expect((mocks.mount.mock.calls[1]![3] as Locator).charOffset).toBe(3000);
});
