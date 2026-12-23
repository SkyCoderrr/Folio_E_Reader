// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import txtExample from '../../../contract/examples/txt_prepare.json';
import openExample from '../../../contract/examples/book_open.json';
import type { Bookmark, BookRecord } from '@contract/types';
import type { RendererEventMap } from '../../engine/renderers/Renderer';
import type { Locator } from '@contract/types';
import { useSettings } from '../../state/settingsStore';
import { mergePatch, prune } from '../../state/appearance';
import type { Settings, SettingsPatch } from '@contract/types';
import defaults from '../../../contract/settings.defaults.json';
import { ReaderView } from './ReaderView';
import { createRenderer } from '../../engine/renderers/createRenderer';
import MainApp from '../../app/MainApp';
import { useLibrary } from '../../state/libraryStore';
import { useNavigation } from '../../state/navigation';
import { epubSource } from '../../engine/book/epubSource';
import * as epubMeasurements from '../../engine/book/epubMeasurements';
import { overlays } from '../../state/overlayStore';
import { noteEditor } from '../notes/noteEditor';
import { noteStore } from '../notes/noteStore';
import { visitNote } from '../notes/noteVisit';
import { noteRow } from '../notes/testRows';
import { closedHistories } from './session/jumpHistory';
import { unsavedPlaces } from '../../engine/locator';

const mocks = vi.hoisted(() => ({
  mount: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  destroy: vi.fn(),
  sourceDestroy: vi.fn(),
  setStyle: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  page: vi.fn(),
  edge: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  chapterEnd: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  invoke: vi.fn(),
  listeners: new Map<string, () => void>(),
  saved: null as Locator | null,
  pages: null as unknown,
  stop: vi.fn(),
  wheel: vi.fn(),
  unsubscribe: vi.fn(),
  getLocator: vi.fn(),
  /** Under way until a test reports the arrival (relocate 'goto'), like a section that is loading. */
  goTo: vi.fn<(...args: unknown[]) => Promise<void>>(() => new Promise(() => undefined)),
  /** Characters a page turn moves: how the renderer below measures distances. */
  pageChars: 1000,
  atEnd: false,
  effectivePages: 1,
  minSpread: vi.fn(),
  rect: vi.fn(),
  anchorCfi: vi.fn(),
  scrollBy: vi.fn(),
  window: null as { fullscreen: boolean } | null,
  events: new Map<string, (event: never) => void>(),
  toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }),
  overlap: vi.fn(),
  scrollerSettings: vi.fn(),
  scroller: vi.fn(),
  drop: undefined as
    | ((event: { payload: { type: 'enter' | 'over' | 'leave' | 'drop'; paths: string[] } }) => void)
    | undefined,
  stopDrop: vi.fn(),
  current: {
    sectionIndex: 1,
    cfi: null,
    charOffset: 42,
    globalCharOffset: null,
    progress: 0.4,
    snippet: 'restored',
  } as Locator,
}));
vi.mock('../../engine/book/epubSource', () => ({
  epubSource: vi.fn(async () => ({
    sections: [
      { id: 'one', size: 1000, createDocument: () => new Promise<Document>(() => {}) },
      { id: 'two', size: 3000, createDocument: () => new Promise<Document>(() => {}) },
    ],
    toc: [
      { label: 'First chapter', href: 'one' },
      { label: 'Second chapter', href: 'two' },
    ],
    resolveHref: (href: string) => ({ index: href === 'one' ? 0 : 1 }),
    metadata: { title: 'Fixture' },
    destroy: mocks.sourceDestroy,
  })),
}));
vi.mock('../../engine/renderers/createRenderer', async (original) => ({
  ...(await original<typeof import('../../engine/renderers/createRenderer')>()),
  createRenderer: vi.fn((layout: { flow?: string; pagesPerView?: number }) => ({
    renderer: new (class {
      kind = layout.flow === 'paged' || layout.pagesPerView === 2 ? 'paged' : 'continuous';
      holdStart = () => false;
      holdMove = () => false;
      holdEnd = vi.fn();
      sectionCount = 2;
      mount = mocks.mount;
      destroy = mocks.destroy;
      setStyle = mocks.setStyle;
      page = mocks.page;
      // Without the signal (navigator.test.ts).
      goToSectionEdge = (...[index, edge]: unknown[]) => mocks.edge(index, edge);
      goToChapterEnd = (...[start, end]: unknown[]) => mocks.chapterEnd(start, end);
      getSectionIndex = () => 1;
      getLocator = mocks.getLocator;
      on = (name: string, cb: (event: never) => void) => {
        mocks.events.set(name, cb);
        return mocks.unsubscribe;
      };
      goTo = (target: unknown) => mocks.goTo(target);
      setMinSpreadWidth = mocks.minSpread;
      setPageOverlapLines = mocks.overlap;
      getEffectivePagesPerView = () => mocks.effectivePages;
      pagesAway = (l: Locator) => {
        const here = mocks.getLocator() as Locator;
        return l.sectionIndex === here.sectionIndex ? Math.abs(l.charOffset - here.charOffset) / mocks.pageChars : Infinity;
      };
      scrollBy = mocks.scrollBy;
      getLocatorRect = mocks.rect;
      getAnchorCfi = mocks.anchorCfi;
      isAtEnd = () => mocks.atEnd;
      getViewportHeight = () => 800;
      cancelScrollAnimation = vi.fn();
      getScrollTop = () => 100;
      getMaxScroll = () => 1000;
      getLineHeight = () => 35;
    })(),
  })),
}));
vi.mock('../../engine/input/smoothScroller', () => ({
  SmoothScroller: class {
    #target: { page(direction: 1 | -1): void };
    constructor(...args: [{ page(direction: 1 | -1): void }, ...unknown[]]) {
      this.#target = args[0];
      mocks.scroller(...args);
    }
    press = (direction: 1 | -1, unit: string) => unit === 'page' && this.#target.page(direction);
    release = vi.fn();
    set settings(value: unknown) {
      mocks.scrollerSettings(value);
    }
    stop = mocks.stop;
    wheel = mocks.wheel;
    setReducedMotion = vi.fn();
  },
}));
vi.mock('../../engine/locator', async (original) => ({
  ...(await original<typeof import('../../engine/locator')>()),
  positionKey: async () => 'pos:fixture',
}));
vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (path: string) => `asset:${path}` }));
vi.mock('../../ipc/commands', async (original) => ({
  ...(await original<typeof import('../../ipc/commands')>()),
  invoke: mocks.invoke,
  annotationsList: (bookId: string | null) => mocks.invoke('annotations_list', { bookId }),
}));
vi.mock('../../ipc/events', () => ({
  listen: async (name: string, cb: () => void) => {
    mocks.listeners.set(name, cb);
    return () => mocks.listeners.delete(name);
  },
}));
vi.mock('../../ui/useWindowState', () => ({
  useWindowState: () => mocks.window,
  windowState: { get: () => mocks.window, subscribe: () => () => undefined },
}));
vi.mock('../../ui/TitleBar', () => ({ TitleBar: () => null }));
vi.mock('../../ui/Toaster', () => ({ Toaster: () => null }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (cb: typeof mocks.drop) => {
      mocks.drop = cb;
      return mocks.stopDrop;
    },
  }),
}));
vi.mock('./ReaderChrome', () => ({
  ReaderChrome: vi.fn(({
    children,
    footer,
    leading,
    commands,
    sidebar,
    layout,
  }: {
    children: React.ReactNode;
    footer: React.ReactNode;
    leading: React.ReactNode;
    commands: { label?: string; onSelect?: () => void }[];
    sidebar: { open: boolean; onToggle: () => void };
    layout: { flow: string; effectivePagesPerView: number };
  }) =>
    createElement(
      'div',
      null,
      leading,
      children,
      footer,
      createElement('button', { onClick: sidebar?.onToggle }, 'Sidebar toggle'),
      createElement(
        'output',
        { 'data-layout': true },
        `${layout?.flow}:${layout?.effectivePagesPerView}`,
      ),
      commands
        .filter((c) => c.label)
        .map((c) => createElement('button', { key: c.label, onClick: c.onSelect }, c.label)),
    )),
}));
vi.mock('../txt/TxtSettingsDialogs', async (original) => ({
  ...(await original<typeof import('../txt/TxtSettingsDialogs')>()),
  TxtSettingsDialogs: ({ onApply }: { onApply: (patch: { encoding: string }) => Promise<void> }) =>
    createElement(
      'button',
      {
        onClick: () => {
          void onApply({ encoding: 'gb18030' });
        },
      },
      'Pick test encoding',
    ),
}));
let root: Root;
let container: HTMLDivElement;
const saveRef = { current: null as (() => Promise<void>) | null };
const back = vi.fn(),
  quit = vi.fn();
let disk: Settings;
beforeEach(() => {
  disk = structuredClone(defaults) as Settings;
  useSettings.setState({ loaded: false });
  useLibrary.setState({ opened: null, openedData: null, books: [], selection: [], query: '', formatFilter: 'all' });
  vi.clearAllMocks();
  mocks.saved = null;
  mocks.pageChars = 1000;
  mocks.atEnd = false;
  mocks.effectivePages = 1;
  window.innerWidth = 1024;
  closedHistories.reset();
  unsavedPlaces.reset();
  mocks.window = null;
  mocks.rect.mockReturnValue(null);
  mocks.anchorCfi.mockReturnValue(null);
  mocks.pages = null;
  mocks.getLocator.mockImplementation(() => mocks.current);
  mocks.listeners.clear();
  mocks.events.clear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  mocks.invoke.mockImplementation(
    async (
      command: string,
      args: { key?: string; value?: unknown; locator?: Locator; patch?: SettingsPatch },
    ) => {
      if (command === 'settings_get') return structuredClone(disk);
      if (command === 'book_open') return openExample.result;
      if (command === 'library_list') return [openExample.result.book];
      if (command === 'app_take_open_files') return [];
      if (command === 'settings_patch') {
        disk = mergePatch(disk, args.patch);
        disk.styleOverrides = prune((disk.styleOverrides ?? {}) as Record<string, unknown>);
        return structuredClone(disk);
      }
      if (command === 'position_get') return mocks.saved;
      if (command === 'bookmarks_list') return [];
      if (command === 'window_set_fullscreen') {
        mocks.window = { fullscreen: (args as { fullscreen: boolean }).fullscreen };
        return null;
      }
      if (command === 'position_save') {
        mocks.saved = args.locator!;
        return null;
      }
      if (command === 'kv_get')
        return args.key === 'reader.pagesPerView' ? mocks.pages : mocks.saved;
      if (command === 'kv_set') {
        if (args.key === 'reader.pagesPerView') mocks.pages = args.value;
        else mocks.saved = args.value as Locator;
        return null;
      }
      return null;
    },
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  overlays.reset();
  useNavigation.setState(useNavigation.getInitialState());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function open() {
  await act(async () => {
    root.render(
      createElement(ReaderView, {
        book: openExample.result.book as BookRecord,
        onBack: back,
        onQuit: quit,
        saveRef,
      }),
    );
  });
}
async function key(code: string, extra = {}) {
  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...extra }),
    );
    window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true, ...extra }));
  });
}
it('flushes the current location before returning and restores it on reopening', async () => {
  await open();
  await key('KeyW', { ctrlKey: true });
  expect(back).toHaveBeenCalledOnce();
  expect(mocks.saved).toEqual(mocks.current);
  await act(async () => root.render(null));
  await open();
  expect(mocks.mount.mock.calls.at(-1)?.[3]).toEqual(mocks.current);
});

it('does not overwrite the saved location when React detaches the reader before cleanup', async () => {
  mocks.getLocator.mockImplementation(() =>
    container.querySelector('.reader-mount')
      ? mocks.current
      : { sectionIndex: 0, cfi: null, charOffset: 0, globalCharOffset: null, progress: 0, snippet: '' },
  );
  await open();
  await key('KeyW', { ctrlKey: true });
  expect(mocks.saved).toEqual(mocks.current);
  await act(async () => root.render(null));
  expect(mocks.saved).toEqual(mocks.current);
  await open();
  expect(mocks.mount.mock.calls.at(-1)?.[3]).toEqual(mocks.current);
});

it('flushes the old renderer position before a layout switch without waiting for debounce', async () => {
  await open();
  mocks.invoke.mockClear();
  await act(async () => useSettings.getState().setReader({ reader: { flow: 'paged' } }));
  expect(mocks.invoke).toHaveBeenCalledWith('position_save', {
    bookId: openExample.result.book.id,
    locator: mocks.current,
  });
  expect(mocks.mount.mock.calls.at(-1)?.[3]).toEqual(mocks.current);
});

it('flushes the latest relocation on direct unmount even after the iframe is gone', async () => {
  await open();
  const latest = { ...mocks.current, charOffset: 777, snippet: 'last live line' };
  await act(async () => mocks.events.get('relocate')?.({ locator: latest, reason: 'scroll' } as never));
  mocks.getLocator.mockReturnValue({
    sectionIndex: 0, cfi: null, charOffset: 0, globalCharOffset: null, progress: 0, snippet: '',
  });
  await act(async () => root.render(null));
  expect(mocks.saved).toEqual(latest);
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
it('restores only a valid saved page preference across reader openings', async () => {
  mocks.pages = '2';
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
it('ignores a second toggle while the replacement renderer is mounting', async () => {
  await open();
  let mounted!: () => void;
  mocks.mount.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        mounted = resolve;
      }),
  );
  await key('KeyD');
  await key('KeyD');
  expect(createRenderer).toHaveBeenCalledTimes(2);
  await act(async () => mounted());
  expect(useSettings.getState().settings.reader.pagesPerView).toBe(2);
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

it('starts in Library, opens through book_open, and returns with Ctrl+W or the reader back button', async () => {
  await act(async () => root.render(createElement(MainApp)));
  expect(container.querySelector('h1')?.textContent).toBe('Library');
  const openBook = async () => {
    const card = container.querySelector('[data-book-id]')!;
    await act(async () => card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(mocks.invoke).toHaveBeenCalledWith('book_open', { bookId: openExample.result.book.id });
    expect(mocks.invoke).toHaveBeenCalledWith('position_get', {
      bookId: openExample.result.book.id,
    });
    expect(container.querySelector('.reader-mount')).not.toBeNull();
    expect(epubSource).toHaveBeenCalledWith(`asset:${openExample.result.book.filePath}`);
  };
  await openBook();
  await key('KeyW', { ctrlKey: true });
  expect(container.querySelector('h1')?.textContent).toBe('Library');
  expect(mocks.invoke).toHaveBeenCalledWith('position_save', {
    bookId: openExample.result.book.id,
    locator: mocks.current,
  });
  await openBook();
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Back to library"]')!.click(),
  );
  expect(container.querySelector('h1')?.textContent).toBe('Library');
  expect(mocks.mount.mock.calls.at(-1)?.[3]).toEqual(mocks.current);
});

it('allows Ctrl+W while the initial reader mount is still pending', async () => {
  let release!: () => void;
  mocks.mount.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  await open();
  await key('KeyW', { ctrlKey: true });
  expect(back).toHaveBeenCalledOnce();
  await act(async () => root.render(null));
  await act(async () => release());
});

it('shows the DropOverlay for native enter/over and hides it on leave/drop while importing paths', async () => {
  await act(async () => root.render(createElement(MainApp)));
  const overlay = () => container.querySelector('[role="presentation"][data-visible]');
  expect(overlay()?.getAttribute('data-visible')).toBe('false');
  for (const type of ['enter', 'over', 'leave', 'enter', 'drop'] as const) {
    await act(async () => mocks.drop!({ payload: { type, paths: ['C:\\fixtures\\books'] } }));
    expect(overlay()?.getAttribute('data-visible')).toBe(
      String(type === 'enter' || type === 'over'),
    );
  }
  expect(mocks.invoke).toHaveBeenCalledWith('library_import', {
    jobId: expect.any(String),
    paths: ['C:\\fixtures\\books'],
  });
  await act(async () => root.render(null));
  expect(mocks.stopDrop).toHaveBeenCalledOnce();
});

function emit<K extends keyof RendererEventMap>(name: K, event: RendererEventMap[K]) {
  mocks.events.get(name)?.(event as never);
}
const button = (label: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
const sidebar = () => container.querySelector('aside[aria-label="Contents"]')!;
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
it('lists, toggles, opens, deletes and undoes bookmarks using IPC', async () => {
  window.innerWidth = 1280; // the sidebar beside the text, where it stays open after a click
  const original = mocks.invoke.getMockImplementation()!;
  let rows: Bookmark[] = [];
  let id = 0;
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
    if (command === 'bookmarks_list') return rows;
    if (command === 'bookmark_add') {
      const row = {
        ...args,
        id: String(++id),
        progress: (args.locator as Locator).progress,
        createdAt: Date.now(),
      } as unknown as Bookmark;
      rows = [...rows, row];
      return row;
    }
    if (command === 'bookmark_remove') {
      rows = rows.filter((b) => b.id !== args.bookmarkId);
      return null;
    }
    return original(command, args);
  });
  mocks.getLocator.mockReturnValue({ ...mocks.current, snippet: 'Visible text '.repeat(10) });
  await open();
  expect(mocks.invoke).toHaveBeenCalledWith('bookmarks_list', {
    bookId: openExample.result.book.id,
  });
  await key('KeyD', { ctrlKey: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]?.chapterTitle).toBe('Second chapter');
  expect(rows[0]?.snippet).toHaveLength(60);
  await key('KeyB', { ctrlKey: true });
  await act(async () =>
    (container.querySelector('ul[aria-label="Bookmarks"] button') as HTMLElement).click(),
  );
  expect(mocks.goTo).toHaveBeenCalledWith(rows[0]?.locator);
  await key('KeyD', { ctrlKey: true });
  expect(rows).toHaveLength(0);
  await act(async () => mocks.toast.mock.calls.at(-1)?.[1].action.onClick());
  expect(rows).toHaveLength(1);
  await act(async () =>
    (
      container.querySelector('button[aria-label="Remove bookmark: Second chapter"]') as HTMLElement
    ).click(),
  );
  expect(rows).toHaveLength(0);
  await act(async () => mocks.toast.mock.calls.at(-1)?.[1].action.onClick());
  expect(rows).toHaveLength(1);
  expect(container.querySelector('ul[aria-label="Bookmarks"]')?.textContent).toContain(
    'Visible text',
  );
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

it('loads persisted bookmarks and keeps progress order after adding a Unicode snippet', async () => {
  const original = mocks.invoke.getMockImplementation()!;
  const existing: Bookmark = {
    id: '5',
    bookId: openExample.result.book.id,
    locator: { ...mocks.current, charOffset: 100, progress: 0.9 },
    progress: 0.9,
    chapterTitle: 'Later bookmark',
    snippet: 'Later line',
    createdAt: 1,
  };
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
    if (command === 'bookmarks_list') return [existing];
    if (command === 'bookmark_add') return { ...args, id: '6', progress: 0.4, createdAt: 2 };
    return original(command, args);
  });
  mocks.getLocator.mockReturnValue({ ...mocks.current, snippet: '\u{1f600}'.repeat(70) });
  await open();
  await key('KeyB', { ctrlKey: true });
  // Rows are named by where they are, not by the title saved with them (it can be a wrong one).
  expect(container.querySelector('ul[aria-label="Bookmarks"]')?.textContent).toContain('Second chapter');
  expect(container.textContent).not.toContain('Later bookmark');
  await key('KeyD', { ctrlKey: true });
  expect(mocks.invoke).toHaveBeenCalledWith(
    'bookmark_add',
    expect.objectContaining({ snippet: '\u{1f600}'.repeat(60) }),
  );
  const labels = [...container.querySelectorAll('ul[aria-label="Bookmarks"] li')].map(
    (li) => li.textContent,
  );
  expect(labels[0]).toContain('40%');
  expect(labels[1]).toContain('Later line');
});

it('opens real Settings from the reader, persists its pane, and returns without remounting', async () => {
  useLibrary.setState({ opened: openExample.result.book as BookRecord });
  await act(async () => root.render(createElement(MainApp)));
  const mounts = mocks.mount.mock.calls.length;
  await act(async () => button('Settings').click());
  expect(container.querySelector('[data-settings-screen]')).not.toBeNull();
  const scrolling = [...container.querySelectorAll('[role="tab"]')].find(
    (e) => e.textContent === 'Scrolling',
  ) as HTMLElement;
  await act(async () => scrolling.click());
  await act(async () => useSettings.getState().flush());
  expect(disk.ui.settingsLastPane).toBe('scrolling');
  await key('Escape');
  expect(container.querySelector('[data-settings-screen]')).toBeNull();
  await key('Comma', { ctrlKey: true });
  expect(
    container.querySelector('[data-settings-screen] [role="tab"][aria-selected="true"]')
      ?.textContent,
  ).toBe('Scrolling');
  expect(mocks.mount).toHaveBeenCalledTimes(mounts);
});

it('leaves the book even when the settings cannot be written, and says so', async () => {
  await open();
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: never) => {
    if (command === 'settings_patch') throw { code: 'IO_ERROR', message: 'disk full' };
    return original(command, args);
  });
  await act(async () => useSettings.getState().patchStyle({ font: { size: 27 } }));
  await key('KeyW', { ctrlKey: true });
  expect(back).toHaveBeenCalledOnce();
  expect(mocks.toast.error.mock.lastCall).toEqual([
    expect.stringContaining('could not be saved'),
    { id: 'settings-save' },
  ]);
  mocks.invoke.mockImplementation(original);
  await act(async () => useSettings.getState().flush());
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

it('queries startup boss failures after listeners and shows a toast and Settings banner', async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: never) => {
    if (command === 'boss_get_status') {
      expect(mocks.listeners.has('boss://register-failed')).toBe(true);
      return {
        enabled: true,
        registered: false,
        shortcut: 'Ctrl+Alt+B',
        error: { code: 'SHORTCUT_IN_USE', message: 'Already occupied' },
      };
    }
    return original(command, args);
  });
  await act(async () => root.render(createElement(MainApp)));
  expect(mocks.toast.error).toHaveBeenCalledWith('Boss key Ctrl+Alt+B is in use by another app. Choose another in Settings › Keyboard.', { id: 'boss-key-registration' });
  await act(async () => mocks.listeners.get('tray://open-settings')?.());
  expect(container.textContent).toContain('Boss key Ctrl+Alt+B is in use by another app');
  expect(container.textContent).not.toContain('Already occupied');
});

it('tray Library saves the current locator before closing the book', async () => {
  useLibrary.setState({ opened: openExample.result.book as BookRecord });
  await act(async () => root.render(createElement(MainApp)));
  await act(async () => mocks.listeners.get('tray://open-library')?.());
  expect(mocks.saved).toEqual(mocks.current);
  expect(useLibrary.getState().opened).toBeNull();
});

it('runs the library folder picker, move confirmation and managed reset flow', async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
    if (command === 'dialog_pick_folder') return 'C:\\NewBooks';
    if (command === 'library_set_folder') {
      disk.library.folder = args.path as string | null;
      (
        mocks.listeners.get('settings://changed') as unknown as (event: {
          settings: Settings;
          cause: string;
        }) => void
      )({ settings: structuredClone(disk), cause: 'libraryFolder' });
      return { libraryDir: args.path ?? 'C:\\DefaultLibrary', moved: 1, failed: [] };
    }
    return original(command, args);
  });
  await act(async () => root.render(createElement(MainApp)));
  await key('Comma', { ctrlKey: true });
  const libraryTab = [...container.querySelectorAll('[role="tab"]')].find(
    (e) => e.textContent === 'Library',
  ) as HTMLElement;
  await act(async () => libraryTab.click());
  await act(async () =>
    [...container.querySelectorAll('button')]
      .find((b) => b.textContent?.startsWith('Change'))!
      .click(),
  );
  expect(document.body.textContent).toContain('Move existing books?');
  expect(mocks.invoke.mock.calls.some(([c]) => c === 'library_set_folder')).toBe(false);
  const clickDialog = async (text: string) =>
    act(async () =>
      (
        [...document.body.querySelectorAll('button')].find(
          (e) => e.textContent === text,
        ) as HTMLElement
      ).click(),
    );
  await clickDialog('Move books');
  expect(mocks.invoke).toHaveBeenCalledWith('library_set_folder', {
    path: 'C:\\NewBooks',
    moveFiles: true,
  });
  expect(container.querySelector('[data-testid="library-dir"]')?.textContent).toBe('C:\\NewBooks');
  await act(async () => button('Reset to default').click());
  await clickDialog('Leave them');
  expect(mocks.invoke).toHaveBeenCalledWith('library_set_folder', { path: null, moveFiles: false });
  expect(useSettings.getState().settings.library.folder).toBeNull();
});

it('shows managed folder failures inline and leaves the confirmation available to retry', async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: never) => {
    if (command === 'dialog_pick_folder') return 'C:\\NoAccess';
    if (command === 'library_set_folder') throw { code: 'IO_ERROR', message: 'Access denied' };
    return original(command, args);
  });
  await act(async () => root.render(createElement(MainApp)));
  await key('Comma', { ctrlKey: true });
  const tab = [...container.querySelectorAll('[role="tab"]')].find(
    (e) => e.textContent === 'Library',
  ) as HTMLElement;
  await act(async () => tab.click());
  await act(async () =>
    [...container.querySelectorAll('button')]
      .find((b) => b.textContent?.startsWith('Change'))!
      .click(),
  );
  await act(async () =>
    (
      [...document.body.querySelectorAll('button')].find(
        (e) => e.textContent === 'Move books',
      ) as HTMLElement
    ).click(),
  );
  const alert = document.querySelector('[role="dialog"] [role="alert"]'); // not on the dimmed page
  expect(alert?.textContent).toContain('A file could not be read or written.'); // IO_ERROR copy
  expect(document.body.textContent).not.toContain('Access denied');
});

it('records and resets keybindings through the real Keyboard pane', async () => {
  await act(async () => root.render(createElement(MainApp)));
  await key('Comma', { ctrlKey: true });
  const tab = [...container.querySelectorAll('[role="tab"]')].find(
    (e) => e.textContent === 'Keyboard',
  ) as HTMLElement;
  await act(async () => tab.click());
  await act(async () =>
    (
      container.querySelector('[aria-label="Add shortcut for Appearance panel"]') as HTMLElement
    ).click(),
  );
  await key('KeyJ', { ctrlKey: true });
  expect(useSettings.getState().settings.keybindings['appearance.toggle']).toEqual(['A', 'Ctrl+J']);
  await act(async () => useSettings.getState().flush());
  expect(disk.keybindings['appearance.toggle']).toEqual(['A', 'Ctrl+J']);
  await act(async () =>
    (container.querySelector('[aria-label="Reset Appearance panel"]') as HTMLElement).click(),
  );
  expect(useSettings.getState().settings.keybindings['appearance.toggle']).toBeUndefined();
});

it('records a boss chord through managed IPC and shows switch failures inline', async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
    if (command === 'boss_get_status')
      return { enabled: false, registered: false, shortcut: 'Ctrl+Alt+B', error: null };
    if (command === 'boss_set_shortcut')
      return { enabled: false, registered: false, shortcut: args.shortcut, error: null };
    if (command === 'boss_set_enabled')
      throw { code: 'SHORTCUT_IN_USE', message: 'Another app owns this chord' };
    return original(command, args);
  });
  await act(async () => root.render(createElement(MainApp)));
  await key('Comma', { ctrlKey: true });
  const tab = [...container.querySelectorAll('[role="tab"]')].find(
    (e) => e.textContent === 'Keyboard',
  ) as HTMLElement;
  await act(async () => tab.click());
  await act(async () => button('Record').click());
  await key('KeyJ', { ctrlKey: true, altKey: true });
  expect(mocks.invoke).toHaveBeenCalledWith('boss_set_shortcut', { shortcut: 'Ctrl+Alt+J' });
  await act(async () => (container.querySelector('[role="switch"]') as HTMLElement).click());
  expect(mocks.invoke).toHaveBeenCalledWith('boss_set_enabled', { enabled: true });
  expect(container.textContent).toContain('That shortcut is used by another app.'); // SHORTCUT_IN_USE copy
});

it('reprepares an open TXT after global TXT settings persist, preserving its locator', async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: never) => {
    if (command === 'txt_prepare') return txtExample.result;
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
  expect(mocks.mount).toHaveBeenCalledOnce();
  await act(async () => {
    useSettings.getState().patch({ txt: { paragraphMode: 'blank' } });
    await useSettings.getState().flush();
  });
  expect(disk.txt.paragraphMode).toBe('blank');
  expect(mocks.invoke.mock.calls.filter(([c]) => c === 'txt_prepare')).toHaveLength(2);
  expect(mocks.mount.mock.calls.at(-1)?.[3]).toEqual(mocks.current);
});

function controlledFrames() {
  let time = 0,
    id = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(++id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  return async (ms = 16) =>
    act(async () => {
      time += ms;
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((cb) => cb(time));
    });
}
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
it('coalesces bookmark positions on scroll/relocate and removes a margin mark with undo', async () => {
  const frame = controlledFrames();
  const original = mocks.invoke.getMockImplementation()!;
  const bookmark: Bookmark = {
    id: '1',
    bookId: openExample.result.book.id,
    locator: mocks.current,
    progress: 0.4,
    chapterTitle: 'Chapter',
    snippet: 'text',
    createdAt: 1,
  };
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) =>
    command === 'bookmarks_list' ? [bookmark] : original(command, args),
  );
  mocks.rect.mockReturnValue({ left: 260, right: 270, top: 200, bottom: 224, marginLeft: 100 });
  await open();
  await frame();
  const mark = container.querySelector('button[aria-label="Remove bookmark"]') as HTMLElement;
  expect(mark).not.toBeNull();
  expect(mark.parentElement?.style.left).toBe('82px');
  expect(mark.parentElement?.style.top).toBe('200px');
  mocks.rect.mockClear();
  await act(async () => {
    const host = container.querySelector('.reader-mount')!;
    host.dispatchEvent(new Event('scroll'));
    host.dispatchEvent(new Event('scroll'));
    emit('relocate', { locator: mocks.current, reason: 'scroll' });
  });
  expect(mocks.rect).not.toHaveBeenCalled();
  mocks.rect.mockReturnValue(null);
  await frame();
  expect(mocks.rect).toHaveBeenCalledTimes(1);
  expect(container.querySelector('button[aria-label="Remove bookmark"]')).toBeNull();
  mocks.rect.mockReturnValue({ left: 260, right: 270, top: 300, bottom: 324, marginLeft: 100 });
  await act(async () => emit('relocate', { locator: mocks.current, reason: 'resize' }));
  await frame();
  await act(async () =>
    (container.querySelector('button[aria-label="Remove bookmark"]') as HTMLElement).click(),
  );
  await frame();
  expect(mocks.invoke).toHaveBeenCalledWith('bookmark_remove', { bookmarkId: '1' });
  expect(container.querySelector('button[aria-label="Remove bookmark"]')).toBeNull();
  expect(mocks.toast).toHaveBeenCalledWith(
    'Bookmark removed',
    expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }),
  );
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
describe('Search and Go to asked for while the book opens', () => {
  const opening = async (...keys: [string, object?][]) => {
    let ready!: () => void;
    mocks.mount.mockImplementationOnce(() => new Promise<void>((resolve) => (ready = resolve)));
    await open();
    for (const [code, extra] of keys) await key(code, extra);
    const before = [sidebar().getAttribute('data-open'), !!document.querySelector('#reader-goto')];
    expect(before).toEqual([keys.some(([code]) => code === 'KeyT') ? 'true' : 'false', false]);
    await act(async () => ready());
    return { tab: sidebar().getAttribute('data-open') === 'true' && sidebar().querySelector('[role="tab"][aria-selected="true"]')?.textContent, goto: !!document.querySelector('#reader-goto') };
  };
  const ctrl = { ctrlKey: true };
  it.each<[string, [string, object?][], { tab: string | false; goto: boolean }]>([
    ['Ctrl+F', [['KeyF', ctrl]], { tab: 'Search', goto: false }],
    ['the last one counts', [['KeyF', ctrl], ['KeyG', ctrl]], { tab: false, goto: true }],
    ['Escape calls it off', [['KeyG', ctrl], ['Escape']], { tab: false, goto: false }],
    ['another panel comes instead', [['KeyG', ctrl], ['KeyT']], { tab: 'Contents', goto: false }],
    ['Ctrl+D is ignored and changes nothing', [['KeyF', ctrl], ['KeyD', ctrl]], { tab: 'Search', goto: false }],
  ])('%s', async (_name, keys, expected) => {
    expect(await opening(...keys)).toEqual(expected);
    expect(mocks.invoke.mock.calls.some(([name]) => name === 'bookmark_add')).toBe(false);
  });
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

it('logs a failed background EPUB cache save without notifying or delaying the mounted reader', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const source = await epubSource('fixture');
  source.sections = [0, 1].map((i) => ({
    ...source.sections[i]!,
    createDocument: async () =>
      new DOMParser().parseFromString(`<body>${'x'.repeat(1000)}</body>`, 'text/html'),
  }));
  vi.mocked(epubSource).mockResolvedValueOnce(source);
  const original = mocks.invoke.getMockImplementation()!;
  let rejectSave!: (error: unknown) => void;
  mocks.invoke.mockImplementation(async (command: string, args: never) => {
    if (command === 'book_open') return { ...openExample.result,
      epubMetrics: { fileHash: 'a'.repeat(64), sectionChars: [], tocFragmentOffsets: {} } };
    if (command === 'book_set_section_chars') return new Promise((_, reject) => { rejectSave = reject; });
    return original(command, args);
  });
  await open();
  await act(async () => vi.waitFor(() => expect(rejectSave).toBeTypeOf('function')));
  expect(mocks.invoke).toHaveBeenCalledWith('book_set_section_chars', {
    bookId: openExample.result.book.id,
    metrics: { fileHash: 'a'.repeat(64), sectionChars: [1000, 1000], tocFragmentOffsets: {} },
  });
  expect(mocks.mount).toHaveBeenCalledOnce();
  // Opening has completed even though the optional cache write is still pending.
  await key('PageDown');
  expect(mocks.page).toHaveBeenCalledWith(1);
  await act(async () => rejectSave('book_set_section_chars not allowed'));
  expect(warn).toHaveBeenCalledWith('[reader] save EPUB measurements', 'book_set_section_chars not allowed');
  expect(mocks.toast.error).not.toHaveBeenCalled();
  expect(mocks.invoke.mock.calls.some(([name]) => name === 'stats_query')).toBe(false);
});

it('opens a warm EPUB without measuring or saving its cache', async () => {
  const measure = vi.spyOn(epubMeasurements, 'measureEpubSections');
  const source = await epubSource('fixture');
  const read = vi.fn(async () => new DOMParser().parseFromString('<body>text</body>', 'text/html'));
  source.sections = source.sections.map((section) => ({ ...section, createDocument: read }));
  vi.mocked(epubSource).mockResolvedValueOnce(source);
  await open();
  expect(mocks.mount).toHaveBeenCalledOnce();
  expect(read).not.toHaveBeenCalled();
  expect(measure).not.toHaveBeenCalled();
  expect(mocks.invoke.mock.calls.some(([name]) => name === 'book_set_section_chars')).toBe(false);
  const { ReaderChrome } = await import('./ReaderChrome');
  expect(vi.mocked(ReaderChrome).mock.calls.at(-1)![0].readout).not.toBe('Preparing chapters…');
  expect(vi.mocked(createRenderer).mock.calls[0]![1]!.locatorBridge?.sectionChars?.()).toEqual([100, 200]);
});

it('discards background measurements after disposal without saving or publishing state', async () => {
  const { ReaderSession } = await import('./session/ReaderSession');
  const source = await epubSource('fixture');
  let release!: (doc: Document) => void;
  const read = vi.fn(() => new Promise<Document>((resolve) => { release = resolve; }));
  const nextRead = vi.fn(async () => new DOMParser().parseFromString('<body>next</body>', 'text/html'));
  source.sections = [
    { ...source.sections[0]!, createDocument: read },
    { ...source.sections[1]!, createDocument: nextRead },
  ];
  vi.mocked(epubSource).mockResolvedValueOnce(source);
  const session = new ReaderSession(openExample.result.book as BookRecord, container, { onBack: back }, {
    ...openExample.result, book: openExample.result.book as BookRecord,
    epubMetrics: { fileHash: 'a'.repeat(64), sectionChars: [], tocFragmentOffsets: {} },
  });
  const changed = vi.fn();
  session.subscribe(changed);
  await act(async () => session.start());
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  expect(mocks.mount).toHaveBeenCalledOnce();
  expect(session.getState().measuring).toBe(true);
  session.dispose();
  const before = session.getState();
  changed.mockClear();
  await act(async () => release(new DOMParser().parseFromString('<body>finished</body>', 'text/html')));
  expect(session.getState()).toBe(before);
  expect(changed).not.toHaveBeenCalled();
  expect(nextRead).not.toHaveBeenCalled();
  expect(mocks.invoke.mock.calls.some(([name]) => name === 'book_set_section_chars')).toBe(false);
  expect(mocks.sourceDestroy).toHaveBeenCalledOnce();
  expect(mocks.toast.error).not.toHaveBeenCalled();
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

it('the wheel over a bar that lies on the text moves the book, and closes what was opened at a place', async () => {
  await open();
  const wheel = (target: Element, init: WheelEventInit = {}) =>
    act(async () => void target.dispatchEvent(new WheelEvent('wheel', { deltaY: 90, bubbles: true, cancelable: true, ...init })));
  const bar = container.appendChild(document.createElement('div'));
  bar.dataset.overText = '';
  bar.innerHTML = '<button>One</button><p style="overflow-y: auto">long</p>';
  const close = vi.fn();
  await act(async () => overlays.open({ id: 'x', kind: 'popover', close }));
  await wheel(bar.querySelector('button')!);
  expect(mocks.wheel).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledWith('move');
  // What scrolls itself keeps the wheel, and Ctrl makes the text larger.
  Object.defineProperty(bar.querySelector('p')!, 'scrollHeight', { value: 500 });
  await wheel(bar.querySelector('p')!);
  await wheel(bar, { ctrlKey: true });
  await wheel(sidebar());
  expect(mocks.wheel).toHaveBeenCalledOnce();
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
it('a bookmark stores the progress the footer shows (one locator, one progress)', async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) =>
    command === 'bookmark_add'
      ? { ...args, id: 'b1', progress: (args.locator as Locator).progress, createdAt: 0 }
      : original(command, args as never),
  );
  await open();
  const here = { ...mocks.current, progress: 0.4567 };
  mocks.getLocator.mockReturnValue(here);
  await act(async () => emit('relocate', { locator: here, reason: 'scroll' }));
  expect(container.textContent).toContain('46%');
  await key('KeyD', { ctrlKey: true });
  const add = mocks.invoke.mock.calls.find(([command]) => command === 'bookmark_add')!;
  expect((add[1] as { locator: Locator }).locator.progress).toBe(0.4567);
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
      return structuredClone((disk = mergePatch(disk, args.patch as SettingsPatch)));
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
it('N9: global TXT setting edits made in Settings re-split once, when the reader resumes', async () => {
  let prepares = 0;
  mocks.invoke.mockImplementation(async (command: string, args: { patch?: SettingsPatch }) => {
    if (command === 'settings_get') return structuredClone(disk);
      if (command === 'book_open') return openExample.result;
    if (command === 'settings_patch') {
      disk = mergePatch(disk, args.patch);
      return structuredClone(disk);
    }
    if (command === 'position_get') return mocks.current;
    if (command === 'txt_prepare') {
      prepares++;
      return txtExample.result;
    }
    return null;
  });
  const book = { ...openExample.result.book, format: 'txt' } as BookRecord;
  const render = (suspended: boolean) =>
    act(async () =>
      root.render(
        createElement(ReaderView, {
          book,
          onBack: back,
          onQuit: quit,
          saveRef,
          suspended,
        }),
      ),
    );
  await render(false);
  expect(prepares).toBe(1);
  await render(true);
  for (const size of [5000, 6000, 7000])
    await act(async () => useSettings.getState().patch({ txt: { fallbackChunkChars: size } }));
  expect(prepares).toBe(1); // nothing while Settings is open
  await render(false);
  expect(prepares).toBe(2); // once, with the last value
  expect(mocks.mount).toHaveBeenCalledTimes(2);
});

it('shows the fatal panel when a layout remount fails after teardown', async () => {
  await open();
  mocks.mount.mockRejectedValueOnce({ code: 'IO_ERROR', message: 'private mount detail' });
  await key('KeyD');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('A file could not be read or written.');
  expect(container.textContent).not.toContain('private mount detail');
  expect(mocks.toast.error).not.toHaveBeenCalled();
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
it('keeps chrome callbacks, command entries and footer stable on unchanged reading data', async () => {
  const { ReaderChrome } = await import('./ReaderChrome');
  const chrome = vi.mocked(ReaderChrome);
  await open();
  await act(async () => emit('relocate', { locator: { ...mocks.current }, reason: 'scroll' }));
  const before = chrome.mock.calls.at(-1)![0];
  await act(async () => emit('relocate', { locator: { ...mocks.current }, reason: 'scroll' }));
  const after = chrome.mock.calls.at(-1)![0];
  for (const prop of ['focusHome', 'onPressUsed', 'footer', 'commands'] as const)
    expect(after[prop]).toBe(before[prop]);
});
it('retains a failed global TXT re-split for retry when Settings closes again', async () => {
  const original = mocks.invoke.getMockImplementation()!;
  let prepares = 0;
  mocks.invoke.mockImplementation(async (command: string, args: never) => {
    if (command === 'txt_prepare') {
      if (++prepares === 2) throw { code: 'IO_ERROR', message: 'read failed' };
      return txtExample.result;
    }
    return original(command, args);
  });
  const book = { ...openExample.result.book, format: 'txt' } as BookRecord;
  const render = (suspended: boolean) => act(async () => root.render(createElement(ReaderView, { book, onBack: back, onQuit: quit, saveRef, suspended })));
  await render(false);
  await act(async () => useSettings.getState().patch({ txt: { fallbackChunkChars: 7000 } }));
  expect(prepares).toBe(2);
  expect(mocks.mount).toHaveBeenCalledOnce();
  await render(true);
  await render(false);
  expect(prepares).toBe(3);
  expect(mocks.mount).toHaveBeenCalledTimes(2);
  await render(true); await render(false);
  expect(prepares).toBe(3);
});
it('shows the fatal panel when a global TXT re-split cannot remount', async () => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: never) => command === 'txt_prepare' ? txtExample.result : original(command, args));
  const book = { ...openExample.result.book, format: 'txt' } as BookRecord;
  await act(async () => root.render(createElement(ReaderView, { book, onBack: back, onQuit: quit, saveRef })));
  mocks.mount.mockRejectedValueOnce({ code: 'IO_ERROR', message: 'mount failed' });
  await act(async () => useSettings.getState().patch({ txt: { fallbackChunkChars: 7500 } }));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('A file could not be read or written.');
});

it('keeps a chapter label and readout visible during a cold fragment measurement', async () => {
  const { ReaderChrome } = await import('./ReaderChrome');
  disk.chrome.footerProgress = 'chapter';
  const source = await epubSource('fixture');
  source.toc = [{ label: 'First chapter', href: 'one#first' }, { label: 'Subheading', href: 'one#second' }];
  let release!: (doc: Document) => void;
  source.sections = [{ ...source.sections[0]!, createDocument: () => new Promise<Document>((resolve) => { release = resolve; }) }];
  source.resolveHref = () => ({ index: 0, anchor: (doc) => doc.body });
  vi.mocked(epubSource).mockResolvedValueOnce(source);
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: never) => command === 'book_open'
    ? { ...openExample.result, epubMetrics: { fileHash: 'a'.repeat(64), sectionChars: [], tocFragmentOffsets: {} } }
    : original(command, args));
  const restored = { ...mocks.current, sectionIndex: 0, cfi: 'epubcfi(/6/2!/4/2/1:2)', charOffset: 2 };
  mocks.saved = restored;
  await open();
  const chrome = vi.mocked(ReaderChrome).mock.calls.at(-1)![0];
  expect(chrome.readout).toBe('Preparing chapters…');
  expect((chrome.title as React.ReactElement<{ chapter: string }>).props.chapter).toBe('First chapter');
  expect(mocks.mount).toHaveBeenCalledOnce();
  expect(mocks.mount.mock.calls[0]![3]).toEqual(restored);
  expect(container.textContent).not.toContain('Preparing reading progress');
  const bridge = vi.mocked(createRenderer).mock.calls[0]![1]!.locatorBridge!;
  expect(bridge.sectionChars?.()).toBeNull();
  // The user can keep reading while the measurement is pending; completion reads that live spot.
  const live = { ...restored, charOffset: 3, progress: 0.5, globalCharOffset: 3 };
  mocks.getLocator.mockReturnValue(live);
  await act(async () => vi.waitFor(() => expect(release).toBeTypeOf('function')));
  await act(async () => release(new DOMParser().parseFromString('<body>😀text</body>', 'text/html')));
  expect(mocks.mount).toHaveBeenCalledOnce();
  expect(mocks.goTo).not.toHaveBeenCalled();
  expect(bridge.sectionChars?.()).toEqual([6]);
  expect(container.textContent).toContain('50%');
  expect(vi.mocked(ReaderChrome).mock.calls.at(-1)![0].readout).not.toBe('Preparing chapters…');
});
it('does not consume a newer TXT settings edit while an older split is preparing', async () => {
  const original = mocks.invoke.getMockImplementation()!;
  let prepares = 0;
  let release!: () => void;
  mocks.invoke.mockImplementation(async (command: string, args: never) => {
    if (command === 'txt_prepare') {
      if (++prepares === 2) await new Promise<void>((resolve) => { release = resolve; });
      return txtExample.result;
    }
    return original(command, args);
  });
  const book = { ...openExample.result.book, format: 'txt' } as BookRecord;
  await act(async () => root.render(createElement(ReaderView, { book, onBack: back, onQuit: quit, saveRef })));
  await act(async () => useSettings.getState().patch({ txt: { fallbackChunkChars: 6000 } }));
  expect(prepares).toBe(2);
  await act(async () => useSettings.getState().patch({ txt: { fallbackChunkChars: 6500 } }));
  await act(async () => release());
  expect(prepares).toBe(3);
  expect(mocks.mount).toHaveBeenCalledTimes(3);
});

// ── Reader shell: leaving, jumps, sidebar, end of book, opening and failure ──
const relocate = (at: Partial<Locator>, reason: RendererEventMap['relocate']['reason'] = 'scroll') => {
  const locator = { ...mocks.current, ...at };
  mocks.getLocator.mockReturnValue(locator);
  return act(async () => emit('relocate', { locator, reason }));
};
/** A link in the text is followed, and the place arrives. */
const followLink = async (at: Partial<Locator>) => {
  const doc = await loadSection('<a href="two">see there</a>');
  await act(async () => doc.querySelector('a')!.click());
  await relocate(at, 'goto');
};
const rejecting = (command: string, error: unknown = { code: 'DB_ERROR', message: 'disk' }) => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (name: string, args: never) => {
    if (name === command) throw error;
    return original(name, args);
  });
};
it.each(['position_save', 'settings_patch', 'stats_session_save'])(
  'a failing %s never keeps the reader in the book (Ctrl+W, Back, tray)',
  async (command) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    await open();
    now += 20_000; // long enough for a session to be saved
    await act(async () => useSettings.getState().patch({ scroll: { pageOverlapLines: 3 } }));
    rejecting(command);
    await key('KeyW', { ctrlKey: true });
    expect(back).toHaveBeenCalledOnce();
    expect(mocks.toast.error).toHaveBeenCalled();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Back to library"]')!.click());
    expect(back).toHaveBeenCalledTimes(2);
    await expect(saveRef.current!()).resolves.toBeUndefined(); // the tray and quitting wait for this
  },
);
it('a save that never answers holds the reader for at most 1.5 s', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await open();
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation((name: string, args: never) =>
    name === 'position_save' ? new Promise(() => undefined) : original(name, args));
  vi.useFakeTimers();
  try {
    await key('KeyW', { ctrlKey: true });
    await act(async () => vi.advanceTimersByTimeAsync(1400));
    expect(back).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(back).toHaveBeenCalledOnce();
    expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringContaining('Your place in this book could not be saved'), expect.anything());
  } finally {
    vi.useRealTimers();
  }
});

const backPill = () => [...container.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Back to 1'));
it('a jump offers the way back; Alt+Left and Alt+Right retrace it', async () => {
  await open();
  const left = { ...mocks.current, sectionIndex: 0, charOffset: 12, globalCharOffset: 12, progress: 0.12, snippet: 'left here' };
  await relocate(left);
  await key('End', { ctrlKey: true });
  await relocate({ charOffset: 9000, globalCharOffset: 9000, progress: 1 }, 'goto');
  expect(backPill()?.textContent).toBe('Back to 12%');
  await key('ArrowLeft', { altKey: true });
  expect(mocks.goTo).toHaveBeenLastCalledWith(left);
  expect(mocks.page).not.toHaveBeenCalled();
  await relocate(left, 'goto');
  expect(backPill()).toBeUndefined();
  await key('ArrowRight', { altKey: true });
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ charOffset: 9000, progress: 1 }));
});
it('in paged flow the way back stands in the margin; without a margin it goes by itself, but not from under the pointer or the focus', async () => {
  const group = () => container.querySelector<HTMLElement>('[aria-label="Return to where you were"]');
  const jump = async () => {
    await relocate({ sectionIndex: 0, charOffset: 12, globalCharOffset: 12, progress: 0.12 });
    await followLink({ charOffset: 9000, globalCharOffset: 9000, progress: 0.9 });
  };
  disk.reader.flow = 'paged';
  vi.useFakeTimers();
  try {
    await open();
    await jump();
    const wait = () => act(async () => vi.advanceTimersByTimeAsync(6500));
    await wait();
    expect(group()?.dataset.compact).toBe('true');
    expect(group()?.closest('[class*=dock]')).toBeNull();
    await act(async () => useSettings.getState().patchStyle({ layout: { marginY: 0 } }));
    await act(async () => group()!.querySelector('button')!.focus());
    await wait();
    expect(group()).not.toBeNull();
    await act(async () => container.querySelector<HTMLElement>('.reader-mount')!.focus());
    await wait();
    expect(group()).toBeNull();
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Back to 12%')).toBe(true); // More
  } finally {
    vi.useRealTimers();
  }
});
it('a link inside the book is a jump too, and closing the book right after it keeps the way back', async () => {
  await open();
  await relocate({ sectionIndex: 0, charOffset: 12, globalCharOffset: 12, progress: 0.12 });
  await followLink({ charOffset: 9000, globalCharOffset: 9000, progress: 0.9 });
  expect(mocks.goTo).toHaveBeenLastCalledWith({ href: 'two' });
  expect(backPill()).toBeDefined();
  await act(async () => root.render(null));
  await open();
  expect(backPill()?.textContent).toBe('Back to 12%');
  await act(async () => backPill()!.click());
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ charOffset: 12, progress: 0.12 }));
});
it('the mouse side buttons retrace jumps', async () => {
  await open();
  await relocate({ sectionIndex: 0, charOffset: 12, globalCharOffset: 12, progress: 0.12 });
  await followLink({ charOffset: 9000, globalCharOffset: 9000, progress: 0.9 });
  const up = new MouseEvent('mouseup', { button: 3, bubbles: true, cancelable: true });
  await act(async () => void window.dispatchEvent(up));
  expect(up.defaultPrevented).toBe(true);
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 0.12 }));
});
const enter = (input: HTMLInputElement) =>
  act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
it('the footer goes to a fraction of the book in the weights the progress uses', async () => {
  await open();
  await key('KeyG', { ctrlKey: true });
  const input = document.querySelector<HTMLInputElement>('#reader-goto')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '20');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await enter(input);
  // Sections hold 100 and 200 characters: a fifth of the book is in the first.
  expect(mocks.goTo).toHaveBeenCalledWith(expect.objectContaining({ sectionIndex: 0, progress: 0.2, snippet: '' }));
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

const withBookmarks = (rows: Bookmark[]) => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) =>
    command === 'bookmarks_list' ? rows : original(command, args as never));
};
const mark = (id: string, charOffset: number): Bookmark => ({
  id, bookId: openExample.result.book.id, locator: { ...mocks.current, charOffset }, progress: 0.4,
  chapterTitle: 'Chapter', snippet: id, createdAt: 1,
});
it('Ctrl+D on a page that shows a bookmark removes it instead of stacking another', async () => {
  withBookmarks([mark('1', 50), mark('2', 60), mark('3', 9000)]);
  mocks.rect.mockImplementation((at: Locator) =>
    at.charOffset < 1000 ? { left: 260, right: 270, top: 200, bottom: 224, marginLeft: 100 } : null);
  await open();
  await key('KeyD', { ctrlKey: true });
  const sent = mocks.invoke.mock.calls.filter(([c]) => String(c).startsWith('bookmark_'));
  expect(sent).toEqual([['bookmark_remove', { bookmarkId: '1' }], ['bookmark_remove', { bookmarkId: '2' }]]);
  expect(mocks.toast).toHaveBeenLastCalledWith('2 bookmarks removed', expect.anything());
});
it('Undo adds no second bookmark to a place that has one again', async () => {
  const left = bookmarkStore([mark('1', 42)]);
  await open();
  await key('KeyB', { ctrlKey: true });
  await act(async () => container.querySelector<HTMLElement>('button[aria-label^="Remove bookmark"]')!.click());
  await key('KeyD', { ctrlKey: true });
  expect(left()).toEqual([42]);
  await act(async () => undos()[0]![1].action!.onClick());
  expect(left()).toEqual([42]);
});
it('the marks stay beside their lines while a panel moves the text aside, and follow a new layout', async () => {
  window.innerWidth = 1400;
  let marginLeft = 100;
  withBookmarks([mark('1', 50)]);
  mocks.rect.mockImplementation(() => ({ left: 260, right: 270, top: 200, bottom: 224, marginLeft }));
  await open();
  const layer = () => container.querySelector<HTMLElement>('[data-bookmark-marks]')!;
  const painted = () => act(async () => void (await new Promise((done) => setTimeout(done, 40))));
  await painted();
  expect(layer().querySelectorAll('button')).toHaveLength(1);
  await key('KeyT');
  expect(layer().style.marginLeft).toBe('var(--sidebar-width)');
  marginLeft = 60;
  await act(async () => emit('layout', null));
  await painted();
  expect((layer().firstElementChild as HTMLElement).style.left).toBe('42px');
  await key('KeyA');
  expect(layer().querySelectorAll('button')).toHaveLength(1);
});
it('deleting bookmarks by key keeps the focus in the list', async () => {
  withBookmarks([mark('1', 1), mark('2', 2)]);
  await open();
  await key('KeyB', { ctrlKey: true });
  const rows = () => [...container.querySelectorAll<HTMLElement>('ul[aria-label="Bookmarks"] li > button:first-child')];
  expect(document.activeElement).toBe(rows()[0]);
  const del = () => act(async () => void document.activeElement!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })));
  await del();
  expect(rows()).toHaveLength(1);
  expect(document.activeElement).toBe(rows()[0]);
  await del();
  expect(document.activeElement?.id).toBe('toc-tab-bookmarks');
});

it('the end panel comes only when more is asked for at the end, and leads back or to the library', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  await open();
  const panel = () => document.querySelector('[role="dialog"]');
  // The renderer says so, whatever asked for the page: a key, a click or the wheel.
  const askAt = (t: number) => {
    now = t;
    return act(async () => emit('pastEnd', null));
  };
  await relocate({ charOffset: 9000, progress: 1 });
  expect(panel()).toBeNull(); // arriving is not asking
  await askAt(100);
  expect(panel()).toBeNull(); // still paging fast
  await askAt(1000);
  expect(panel()?.textContent).toContain('The end');
  const press = (label: string) => act(async () =>
    [...panel()!.querySelectorAll('button')].find((b) => b.textContent === label)!.click());
  await press('Read again');
  expect(mocks.edge).toHaveBeenCalledWith(0, 'start');
  await askAt(2000);
  await press('Back to library');
  expect(back).toHaveBeenCalledOnce();
});
it.each([['PageUp', {}], ['Space', { shiftKey: true }], ['ArrowLeft', {}], ['ArrowUp', {}]])(
  '%s closes the end panel and turns no page', async (code, extra) => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    await open();
    await relocate({ charOffset: 9000, progress: 1 });
    now = 1000;
    await act(async () => emit('pastEnd', null));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    const panel = () => document.querySelector('[role="dialog"]');
    const press = (more: KeyboardEventInit) => act(async () => void panel()!.querySelector('button')!.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...more })));
    await press({ code: 'PageDown' });
    expect(panel()).not.toBeNull();
    await press({ code, ...extra });
    expect(panel()).toBeNull();
    expect(mocks.page).not.toHaveBeenCalled();
  });
it('selecting words on the last page, up to its right edge, is not asking for more', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  disk.reader.flow = 'paged';
  await open();
  const surface = container.querySelector<HTMLElement>('.reader-mount')!;
  surface.getBoundingClientRect = () => ({ left: 0, width: 900 }) as DOMRect;
  const frame = surface.appendChild(document.createElement('iframe'));
  frame.getBoundingClientRect = () => ({ left: 0, width: 900 }) as DOMRect;
  await act(async () => void frame.dispatchEvent(new Event('load')));
  mocks.atEnd = true;
  await relocate({ charOffset: 9000, progress: 1 });
  now = 5000;
  const doc = frame.contentDocument!;
  doc.body.textContent = 'less a copyright notice';
  doc.getSelection()!.selectAllChildren(doc.body);
  await act(async () => void doc.body.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 850 })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('says what it is opening only when that takes a moment', async () => {
  vi.useFakeTimers();
  try {
    mocks.mount.mockImplementationOnce(() => new Promise<void>(() => undefined));
    await open();
    expect(container.textContent).not.toContain('Opening');
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Opening Fixture…');
    await act(async () => button('Cancel').click());
    expect(back).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
it('a book that cannot be opened says why, and can be retried or left', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.mocked(epubSource).mockRejectedValueOnce({ code: 'IO_ERROR', message: 'private' });
  await open();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('This book could not be opened');
  expect(document.activeElement?.textContent).toBe('Back to library');
  await act(async () => button('Try again').click());
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(mocks.mount).toHaveBeenCalledOnce();
});
it('a TXT that cannot be decoded offers another encoding and opens with it', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const original = mocks.invoke.getMockImplementation()!;
  let encoding = 'auto';
  mocks.invoke.mockImplementation(async (command: string, args: { patch?: { encoding: string } }) => {
    if (command === 'txt_prefs_set') return void (encoding = args.patch!.encoding);
    if (command === 'txt_prepare') {
      if (encoding === 'auto') throw { code: 'TXT_DECODE_FAILED', message: 'private' };
      return txtExample.result;
    }
    return original(command, args as never);
  });
  const book = { ...openExample.result.book, format: 'txt' } as BookRecord;
  await act(async () => root.render(createElement(ReaderView, { book, onBack: back, onQuit: quit, saveRef })));
  const alert = container.querySelector('[role="alert"]')!;
  await act(async () => [...alert.querySelectorAll('button')].find((b) => b.textContent === 'Text encoding…')!.click());
  await act(async () => button('Pick test encoding').click());
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(mocks.mount).toHaveBeenCalledOnce();
});

// ── Reader shell review ──
it.each([['zh', 290, 1], ['zh', 320, 2], ['en', 1430, 1], ['en', 1100, 2]] as const)(
  'a page turn of a real book counts as reading (%s, %i characters, %i pages)', async (language, chars, pages) => {
    const source = await epubSource('fixture');
    source.metadata.language = language;
    vi.mocked(epubSource).mockResolvedValueOnce(source);
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    window.innerWidth = 1280;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1280);
    mocks.pageChars = chars;
    mocks.effectivePages = pages;
    await open();
    const page = (n: number) => relocate({ charOffset: n * chars, globalCharOffset: n * chars, snippet: '' });
    await page(0);
    for (let n = 1; n <= 3; n++) {
      now += 20_000; // a pace someone can read at: faster is skimming, and does not count
      await page(n);
    }
    await relocate({ charOffset: 90_000, globalCharOffset: 90_000, snippet: '' }); // a flick through the book
    now += 1000;
    await act(async () => void (await saveRef.current!()));
    const saved = mocks.invoke.mock.calls.find(([c]) => c === 'stats_session_save')![1];
    expect(saved.session.charsRead).toBe(3 * chars);
  });

const chars = (n: number): Partial<Locator> => ({ sectionIndex: 1, charOffset: n, globalCharOffset: n, progress: n / 100_000 });
it('a page read after a jump is kept when the reader jumps on, and Home two turns in as well', async () => {
  await open();
  mocks.pageChars = 290; // the TXT, one page
  await relocate(chars(12_000));
  const contents = async (to: number) => {
    await key('KeyG', { ctrlKey: true });
    const input = document.querySelector<HTMLInputElement>('#reader-goto')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, String(to / 1000));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await enter(input);
    await relocate(chars(to), 'goto');
  };
  await contents(30_000);
  await relocate(chars(30_290));
  await contents(60_000);
  expect(backPill()).toBeUndefined();
  expect(button('Back to 30%')).toBeDefined();
  await relocate(chars(60_290));
  await relocate(chars(60_580));
  expect(button('Back to 30%')).toBeDefined(); // in the More menu
  expect(container.querySelector('[aria-label="Return to where you were"]')).toBeNull();
  await key('Home');
  await relocate(chars(60_000), 'goto');
  expect(container.querySelector('[aria-label="Return to where you were"]')?.textContent).toContain('Back to 61%');
});
it('Home where nothing moves, then auto-scroll: that is reading, not a jump', async () => {
  controlledFrames();
  await open();
  await relocate(chars(0), 'mount');
  await key('Home');
  await key('KeyS');
  await relocate(chars(3000));
  expect(container.querySelector('[aria-label="Return to where you were"]')).toBeNull();
});
it('going back to a chapter that cannot be loaded says so and keeps the way back', async () => {
  await open();
  await relocate(chars(12_000));
  await followLink(chars(90_000));
  mocks.goTo.mockResolvedValueOnce(undefined); // done, and no arrival was reported
  await key('ArrowLeft', { altKey: true });
  expect(mocks.toast.error).toHaveBeenCalledWith('This part of the book could not be opened.', expect.anything());
  expect(backPill()?.textContent).toBe('Back to 12%');
  await key('ArrowLeft', { altKey: true });
  await relocate(chars(12_000), 'goto');
  expect(mocks.toast.error).toHaveBeenCalledOnce();
  expect(backPill()).toBeUndefined();
});
it('a page turned while a place is loading calls the jump off without a complaint', async () => {
  await open();
  await relocate(chars(12_000));
  let done!: () => void;
  await followLink(chars(90_000));
  mocks.goTo.mockImplementationOnce(() => new Promise<void>((resolve) => (done = resolve)));
  await key('ArrowLeft', { altKey: true });
  await key('PageDown');
  await act(async () => done());
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

it('a place that could not be saved is still the one the book opens at, and is saved then', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await open();
  mocks.saved = { ...mocks.current, charOffset: 1, progress: 0.1 };
  const works = mocks.invoke.getMockImplementation()!;
  rejecting('position_save');
  await relocate(chars(60_000));
  await key('KeyW', { ctrlKey: true });
  await act(async () => root.render(null));
  mocks.invoke.mockImplementation(works);
  const left = { ...mocks.current, ...chars(60_000) };
  await open();
  expect(mocks.mount.mock.calls.at(-1)?.[3]).toEqual(left);
  await key('KeyW', { ctrlKey: true });
  expect(mocks.saved).toEqual(left);
  await act(async () => root.render(null));
  mocks.saved = { ...mocks.current, charOffset: 7 };
  await open(); // written by now: the stored place counts again
  expect(mocks.mount.mock.calls.at(-1)?.[3]).toEqual(mocks.saved);
});

/** A bookmark table behind the mock: ids go up, removing one that is gone fails. */
const bookmarkStore = (rows: Bookmark[]) => {
  const original = mocks.invoke.getMockImplementation()!;
  let id = 100;
  mocks.invoke.mockImplementation(async (command: string, args: never) => {
    const a = args as { bookmarkId: string } & Pick<Bookmark, 'locator' | 'snippet' | 'chapterTitle' | 'bookId'>;
    if (command === 'bookmarks_list') return [...rows];
    if (command === 'bookmark_remove') {
      const at = rows.findIndex((b) => b.id === a.bookmarkId);
      if (at < 0) throw { code: 'BOOKMARK_NOT_FOUND', message: 'gone' };
      return void rows.splice(at, 1);
    }
    if (command === 'bookmark_add') {
      const row: Bookmark = { ...a, id: String(id++), progress: a.locator.progress, createdAt: 2 };
      rows.push(row);
      return row;
    }
    return original(command, args);
  });
  return () => rows.map((b) => b.locator.charOffset).sort((a, b) => a - b);
};
type Toast = [string, { id: string; action?: { label: string; onClick: () => void } }];
const undos = () => (mocks.toast.mock.calls as unknown as Toast[]).filter(([, o]) => o?.action);
it('every deleted bookmark keeps its own Undo, also after another bookmark is added or the book is closed', async () => {
  const left = bookmarkStore([mark('1', 10), mark('2', 20)]);
  await open();
  await key('KeyB', { ctrlKey: true });
  for (let i = 0; i < 2; i++)
    await act(async () => container.querySelector<HTMLElement>('button[aria-label^="Remove bookmark"]')!.click());
  await key('KeyD', { ctrlKey: true });
  expect(left()).toEqual([42]);
  const ids = (mocks.toast.mock.calls as unknown as Toast[]).map(([, o]) => o.id);
  expect(new Set(ids).size).toBe(3); // no message replaces another
  await act(async () => undos()[0]![1].action!.onClick());
  expect(left()).toEqual([10, 42]);
  expect(container.querySelectorAll('ul[aria-label="Bookmarks"] li')).toHaveLength(2);
  await act(async () => root.render(null));
  await act(async () => undos()[1]![1].action!.onClick());
  expect(left()).toEqual([10, 20, 42]);
});
it('when a later removal fails, the ones already removed can still be brought back', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const left = bookmarkStore([mark('1', 50), mark('2', 60)]);
  const store = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: { bookmarkId?: string }) => {
    if (command === 'bookmark_remove' && args.bookmarkId === '2') throw { code: 'DB_ERROR', message: 'disk' };
    return store(command, args as never);
  });
  mocks.rect.mockReturnValue({ left: 260, right: 270, top: 200, bottom: 224, marginLeft: 100 });
  await open();
  await key('KeyD', { ctrlKey: true });
  expect(mocks.toast.error).toHaveBeenCalledOnce();
  expect(undos().map(([text]) => text)).toEqual(['Bookmark removed']);
  await act(async () => undos()[0]![1].action!.onClick());
  expect(left()).toEqual([50, 60]);
});

it('a TXT bookmark is named by the chapters as they are now, not by its old section number', async () => {
  const sections = (starts: number[], titles: string[]) => ({
    ...txtExample.result, totalChars: 9000,
    sections: starts.map((startChar, index) => ({
      index, startChar, title: titles[index]!, path: `s${index}.html`, chars: (starts[index + 1] ?? 9000) - startChar,
    })),
  });
  let manifest = sections([0, 1000, 3000, 6000], ['Cover', 'Chapter 1', 'Chapter 2', 'Chapter 3']);
  const place = { ...mocks.current, sectionIndex: 2, charOffset: 500, globalCharOffset: 3500, progress: 0.39 };
  bookmarkStore([{ ...mark('1', 500), locator: place, chapterTitle: 'Chapter 2' }]);
  const store = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: never) =>
    command === 'txt_prepare' ? manifest : store(command, args));
  const book = { ...openExample.result.book, format: 'txt' } as BookRecord;
  await act(async () => root.render(createElement(ReaderView, { book, onBack: back, onQuit: quit, saveRef })));
  await key('KeyB', { ctrlKey: true });
  const label = () => container.querySelector('ul[aria-label="Bookmarks"] li')!.textContent;
  expect(label()).toContain('Chapter 2');
  manifest = sections([0, 6000, 8000], ['Before', 'Chapter 3', 'Chapter 4']);
  await act(async () => useSettings.getState().patch({ txt: { fallbackChunkChars: 7500 } }));
  expect(label()).toContain('Before'); // section 2 is Chapter 4 now
});

// ── search in the book ──
const bodies = ['<p>a fox</p>', '<p>one fox and two foxes</p>'];
const bookWithText = () =>
  vi.mocked(epubSource).mockResolvedValue({
    ...({ toc: [{ label: 'First chapter', href: 'one' }, { label: 'Second chapter', href: 'two' }] }),
    format: 'epub',
    sections: bodies.map((b, i) => ({
      id: `s${i}`, size: 100,
      createDocument: async () => new DOMParser().parseFromString(`<body>${b}</body>`, 'text/html'),
    })),
    resolveHref: (href: string) => (/^https?:/.test(href) ? null : { index: href === 'one' ? 0 : 1, anchor: () => null }),
    metadata: { title: 'Fixture' },
    destroy: mocks.sourceDestroy,
  } as never);
const field = () => container.querySelector<HTMLInputElement>('[role="searchbox"]');
const typeQuery = async (query: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), query);
    field()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => void (await new Promise((r) => setTimeout(r, 400))));
};
const inField = (key: string) =>
  act(async () => void field()!.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true })));
const tabNow = () => container.querySelector('[role="tab"][aria-selected="true"]')?.textContent;

it('Ctrl+F searches the book in the sidebar; Escape closes it, and the search is still there afterwards', async () => {
  bookWithText();
  await open();
  await key('KeyF', { ctrlKey: true });
  expect(sidebar().getAttribute('data-open')).toBe('true');
  expect(tabNow()).toBe('Search');
  expect(document.activeElement).toBe(field());
  expect(useSettings.getState().settings.ui.tocOpen).toBe(false); // never opens by itself next time
  await typeQuery('fox');
  expect(container.querySelectorAll('[data-hit]')).toHaveLength(3);
  await inField('Escape');
  expect(sidebar().getAttribute('data-open')).toBe('false');
  expect((document.activeElement as HTMLElement).className).toBe('reader-mount');
  await key('KeyT'); // T is for Contents, whatever was open last
  expect(tabNow()).toBe('Contents');
  await key('KeyF', { ctrlKey: true });
  expect(field()?.value).toBe('fox');
  expect(container.querySelectorAll('[data-hit]')).toHaveLength(3);
});

it('Escape in the search field closes the search before another panel, and full screen comes last', async () => {
  window.innerWidth = 1280;
  bookWithText();
  await open();
  await key('F11');
  await key('KeyF', { ctrlKey: true });
  await act(async () => (container.querySelector('.reader-mount') as HTMLElement).focus());
  await key('KeyA'); // Appearance is on top now
  const appearance = () => overlays.snapshot().some((o) => o.id === 'reader.appearance');
  expect(appearance()).toBe(true);
  await act(async () => field()!.focus());
  await inField('Escape');
  expect(sidebar().getAttribute('data-open')).toBe('false');
  expect(appearance()).toBe(true);
  await key('Escape');
  expect(appearance()).toBe(false);
  expect(mocks.window?.fullscreen).toBe(true);
  await key('Escape');
  expect(mocks.window?.fullscreen).toBe(false);
});

it('stepping through the matches is one jump: one step back returns to the page the reader left', async () => {
  bookWithText();
  await open();
  const left = { ...mocks.current, sectionIndex: 0, charOffset: 0, progress: 0.12, snippet: 'left here' };
  await relocate(left);
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  mocks.pageChars = 4; // every match is on a page of its own
  for (const [sectionIndex, charOffset, progress] of [[0, 2, 0.13], [1, 4, 0.5], [1, 16, 0.9]] as const) {
    await inField('Enter');
    expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ sectionIndex, charOffset }));
    await relocate({ sectionIndex, charOffset, progress }, 'goto');
  }
  expect(backPill()?.textContent).toBe('Back to 12%');
  await key('ArrowLeft', { altKey: true });
  expect(mocks.goTo).toHaveBeenLastCalledWith(left);
  await relocate(left, 'goto');
  expect(backPill()).toBeUndefined();
});

it('a match that can be read where it is does not move the page', async () => {
  bookWithText();
  await open();
  await key('KeyM'); // paged: whatever has a place on the page can be read
  mocks.rect.mockReturnValue({ left: 100, right: 120, top: 200, bottom: 220, marginLeft: 50 });
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  await inField('Enter');
  expect(container.querySelector('[data-hit][aria-current="true"]')).not.toBeNull();
  expect(mocks.goTo).not.toHaveBeenCalled();
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

it.each([[700, 'false'], [900, 'true'], [1280, 'true']])(
  'at %i px a picked match leaves the search open beside the text: %s',
  async (width, still) => {
    window.innerWidth = width;
    bookWithText();
    await open();
    await key('KeyF', { ctrlKey: true });
    await typeQuery('fox');
    await act(async () => container.querySelectorAll<HTMLElement>('[data-hit]')[1]!.click());
    expect(mocks.goTo).toHaveBeenCalledOnce();
    expect(sidebar().getAttribute('data-open')).toBe(still);
  },
);

it('under 800 px Enter goes to the match and closes the panel; the match stays marked until Escape', async () => {
  window.innerWidth = 480;
  bookWithText();
  await open();
  await key('F11');
  const doc = await loadSection(bodies[1]!);
  const highlights = new Map<string, unknown>();
  Object.assign(doc.defaultView!, { CSS: { highlights }, Highlight: class {} });
  mocks.rect.mockReturnValue({ left: 100, right: 120, top: 200, bottom: 220, marginLeft: 50 });
  await key('KeyF', { ctrlKey: true });
  await typeQuery('one');
  await inField('Enter');
  const marks = () => [...highlights.keys()].filter((k) => k.startsWith('folio-search'));
  // The panel lay over the match: it closes as it does for a row, and the text has the keyboard.
  expect(sidebar().getAttribute('data-open')).toBe('false');
  expect((document.activeElement as HTMLElement).className).toBe('reader-mount');
  expect(marks()).toEqual(['folio-search-current']);
  await key('Escape');
  expect(marks()).toEqual([]);
  expect(mocks.window?.fullscreen).toBe(true);
  await key('Escape');
  expect(mocks.window?.fullscreen).toBe(false);
});

it.each([
  ['a page key', () => key('PageDown'), 0],
  ['the wheel over the text', () => act(async () => void container.querySelector('.reader-mount')!.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))), 0],
  ['End', () => key('End', { ctrlKey: true }), 0],
  ['the wheel over the results', () => act(async () => void container.querySelector('[role="tabpanel"]')!.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))), 1],
  ['Tab in the panel', () => act(async () => void field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }))), 1],
] as const)('a step that waits for the scan, then %s', async (_, go, opened) => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  bookWithText();
  const source = await epubSource('');
  const last = source.sections[1]!;
  const read = last.createDocument!.bind(last);
  last.createDocument = async () => (await promise, read());
  await open();
  await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 });
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  await act(async () =>
    void field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })));
  await go();
  mocks.goTo.mockClear();
  await act(async () => (resolve(), void (await new Promise((r) => setTimeout(r, 200)))));
  expect(container.querySelectorAll('[data-hit]')).toHaveLength(3);
  expect(mocks.goTo).toHaveBeenCalledTimes(opened);
});

it('F3 goes on through the matches after one was clicked, wherever the focus is, but not under a dialog', async () => {
  window.innerWidth = 480; // the panel closes over the match, which stays marked
  bookWithText();
  await open();
  await key('F3', { key: 'F3' });
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  await act(async () => container.querySelectorAll<HTMLElement>('[data-hit]')[0]!.click());
  expect(sidebar().getAttribute('data-open')).toBe('false');
  const places = () => mocks.goTo.mock.calls.map(([to]) => (to as Locator).sectionIndex);
  expect(places()).toEqual([0]);
  await key('F3', { key: 'F3' });
  await key('F3', { key: 'F3', shiftKey: true });
  expect(places()).toEqual([0, 1, 0]);
  await act(async () => overlays.open({ id: 'x', kind: 'modal' }));
  await key('F3', { key: 'F3' });
  expect(places()).toHaveLength(3);
  await act(async () => overlays.close('x'));
  await key('KeyF', { ctrlKey: true });
  await act(async () => void field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3', code: 'F3', bubbles: true, cancelable: true })));
  expect(places()).toHaveLength(4); // one step, not one of the panel and one of the reader
});

describe('Escape leads back to where the keyboard was', () => {
  const note = () => document.querySelector<HTMLTextAreaElement>('[data-note-card] textarea');
  const at = (el: () => Element | null) =>
    act(() => vi.waitFor(() => (expect(el()).not.toBeNull(), expect(document.activeElement).toBe(el()))));
  const press = (el: Element, k: string) =>
    act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })));
  const goTo = () => document.querySelector<HTMLInputElement>('#reader-goto');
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
    await key('KeyG', { ctrlKey: true });
    await at(goTo);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(goTo(), '70');
      goTo()!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(goTo()!, 'Enter');
    await at(() => container.querySelector('.reader-mount')); // it goes there to read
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

it('before this page: nothing after the page is listed once the reader is back from a look ahead', async () => {
  bookWithText();
  await open();
  const hits = () => [...container.querySelectorAll('[data-hit]')].map((h) => h.getAttribute('data-hit'));
  const status = () => sidebar().querySelector('[role="status"]')?.textContent;
  const scope = () => [...sidebar().querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent);
  await relocate({ sectionIndex: 1, charOffset: 12, progress: 0.97 }, 'goto');
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  const before = [...sidebar().querySelectorAll('button')].find((b) => b.textContent === 'Before this page')!;
  await act(async () => before.click());
  await typeQuery('foxes');
  await typeQuery('fox');
  expect(hits()).toEqual(['0:2', '1:4']);
  await inField('Escape');
  await relocate({ sectionIndex: 0, charOffset: 5, progress: 0.1 }, 'goto');
  await key('KeyF', { ctrlKey: true });
  expect(container.innerHTML).not.toMatch(/data-hit="1:/); // at once, before any search has run
  await typeQuery('one');
  expect(hits()).toEqual([]);
  expect(sidebar().textContent).toContain('It does not appear before this page.');
  await typeQuery('fox');
  expect(hits()).toEqual(['0:2']);
  // On a visit to a match the place stays, and the panel names it.
  await inField('Enter');
  await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 }, 'goto');
  mocks.rect.mockReturnValue(null);
  await relocate({ sectionIndex: 0, charOffset: 1, progress: 0.01 });
  expect(status()).toMatch(/^1 of 1/);
  expect(scope()).not.toContain('Before this page');
});

const press = async (target: EventTarget, extra: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key: 'F3', code: 'F3', bubbles: true, cancelable: true, ...extra });
  await act(async () => void target.dispatchEvent(event));
  return event.defaultPrevented;
};
const mount = () => container.querySelector<HTMLElement>('.reader-mount')!;

it('Ctrl+F searches for what is selected in the text; in the field it only selects what is typed there', async () => {
  bookWithText();
  await open();
  const doc = await loadSection(bodies[1]!);
  const select = (from: number, to: number) => doc.getSelection()!.setBaseAndExtent(doc.querySelector('p')!.firstChild!, from, doc.querySelector('p')!.firstChild!, to);
  select(4, 7);
  await key('KeyF', { ctrlKey: true });
  expect(field()!.value).toBe('fox');
  await typeQuery('one');
  await key('KeyF', { ctrlKey: true });
  expect(field()!.value).toBe('one');
  await inField('Escape');
  doc.getSelection()!.removeAllRanges();
  await key('KeyF', { ctrlKey: true });
  expect(field()!.value).toBe('one'); // nothing selected: the last words stay
});

it('a bookmark keeps whole words to know its place by, and the place itself as it was', async () => {
  bookWithText();
  await open();
  await loadSection('<p>It was a dark and stormy night, and the rain fell in torrents on the roofs.</p>');
  const at = { ...mocks.current, sectionIndex: 1, charOffset: 12, snippet: 'rk and stormy night, and the rai' };
  mocks.getLocator.mockReturnValue(at);
  await key('KeyD', { ctrlKey: true });
  expect(mocks.invoke).toHaveBeenCalledWith(
    'bookmark_add',
    expect.objectContaining({ locator: at, snippet: '…dark and stormy night, and the rain fell in torrents on…' }),
  );
});

it.each([
  ['the search is closed', false],
  ['a search over the contents gives the sidebar back', true],
])('Earlier mentions end when %s: Ctrl+F then searches the whole book', async (_case, docked) => {
  if (docked) window.innerWidth = 1400;
  bookWithText();
  await open();
  if (docked) await key('KeyT');
  const doc = await loadSection(bodies[1]!);
  const text = doc.querySelector('p')!.firstChild!;
  doc.getSelection()!.setBaseAndExtent(text, 4, text, 7);
  await act(async () => doc.querySelector('p')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
  await act(async () => popup('[role=menuitem]', 'Earlier mentions').click());
  const status = () => sidebar().querySelector('[role=status]')!.textContent;
  await vi.waitFor(() => expect(status()).toMatch(/before/));
  doc.getSelection()!.removeAllRanges();
  await inField('Escape');
  await key('KeyF', { ctrlKey: true });
  expect(field()!.value).toBe('fox');
  await vi.waitFor(() => expect(status()).toBe('3 matches'));
});

it('Enter goes on from the page the reader has moved to, not from the match they left', async () => {
  bookWithText();
  await open();
  await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 });
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  await inField('Enter');
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ sectionIndex: 0, charOffset: 2 }));
  await relocate({ sectionIndex: 0, charOffset: 2, progress: 0.1 }, 'goto');
  await relocate({ sectionIndex: 1, charOffset: 10, progress: 0.8 });
  await inField('Enter');
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ sectionIndex: 1, charOffset: 16 }));
});

describe('F3', () => {
  it('goes through the matches from the text and from the bar, also when the search was closed', async () => {
    bookWithText();
    await open();
    await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 });
    await key('KeyF', { ctrlKey: true });
    await typeQuery('fox');
    const wentTo = (sectionIndex: number, charOffset: number) =>
      expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ sectionIndex, charOffset }));
    expect(await press(mount())).toBe(true);
    wentTo(0, 2);
    expect(await press(button('Sidebar toggle'))).toBe(true);
    wentTo(1, 4);
    await inField('Escape');
    expect(sidebar().getAttribute('data-open')).toBe('false');
    await press(mount());
    wentTo(1, 16);
    await press(mount(), { shiftKey: true });
    wentTo(1, 4);
    expect(mocks.goTo).toHaveBeenCalledTimes(4);
    expect(sidebar().getAttribute('data-open')).toBe('false');
  });
  it('steps once in the panel', async () => {
    bookWithText();
    await open();
    await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 });
    await key('KeyF', { ctrlKey: true });
    await typeQuery('fox');
    await press(field()!);
    expect(mocks.goTo).toHaveBeenCalledOnce();
  });
  it('marks the match it goes to while the search is closed, until Escape', async () => {
    window.innerWidth = 1280; // the panel is beside the text: closing it takes its marks away
    bookWithText();
    await open();
    const doc = await loadSection(bodies[1]!);
    const highlights = new Map<string, unknown>();
    Object.assign(doc.defaultView!, { CSS: { highlights }, Highlight: class {} });
    mocks.rect.mockReturnValue({ left: 100, right: 120, top: 200, bottom: 220, marginLeft: 50 });
    const marks = () => [...highlights.keys()].filter((k) => k.startsWith('folio-search'));
    await key('KeyF', { ctrlKey: true });
    await typeQuery('one');
    await inField('Escape');
    expect(marks()).toEqual([]);
    await press(mount());
    expect(marks()).toEqual(['folio-search-current']);
    await key('Escape');
    expect(marks()).toEqual([]);
  });
  it('leaves the match marked when Contents opens and closes', async () => {
    window.innerWidth = 1280;
    bookWithText();
    await open();
    const doc = await loadSection(bodies[1]!);
    const highlights = new Map<string, unknown>();
    Object.assign(doc.defaultView!, { CSS: { highlights }, Highlight: class {} });
    mocks.rect.mockReturnValue({ left: 100, right: 120, top: 200, bottom: 220, marginLeft: 50 });
    const marks = () => [...highlights.keys()].filter((k) => k.startsWith('folio-search'));
    await key('KeyF', { ctrlKey: true });
    await typeQuery('one');
    await inField('Escape');
    await press(mount());
    for (const isOpen of ['true', 'false']) {
      await key('KeyT');
      expect(sidebar().getAttribute('data-open')).toBe(isOpen);
      expect(marks()).toEqual(['folio-search-current']);
    }
    // From the search itself another tab takes the marks away.
    await key('KeyF', { ctrlKey: true });
    await key('KeyB', { ctrlKey: true });
    expect(marks()).toEqual([]);
  });
  it('takes away what was selected before: the match is what is meant now', async () => {
    bookWithText();
    await open();
    await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 });
    const doc = await loadSection(bodies[0]!);
    await key('KeyF', { ctrlKey: true });
    await typeQuery('fox');
    await inField('Escape');
    doc.getSelection()!.selectAllChildren(doc.body);
    await press(mount());
    expect(mocks.goTo).toHaveBeenCalledOnce();
    expect(doc.getSelection()!.isCollapsed).toBe(true);
  });
  it('does nothing without matches, under a menu or dialog, with Ctrl, or where it has another job', async () => {
    bookWithText();
    await open();
    expect(await press(mount())).toBe(false);
    await key('KeyF', { ctrlKey: true });
    await typeQuery('wolf');
    expect(await press(mount())).toBe(false);
    await typeQuery('fox');
    expect(await press(mount(), { ctrlKey: true })).toBe(false);
    await act(async () => overlays.open({ id: 'menu', kind: 'modal' }));
    expect(await press(mount())).toBe(false);
    await act(async () => overlays.close('menu'));
    await act(async () => useSettings.getState().patch({ keybindings: { 'bookmark.toggle': ['F3'] } }));
    expect(await press(mount())).toBe(true); // a bookmark
    expect(mocks.goTo).not.toHaveBeenCalled();
  });
});

describe('a book that is opened for a highlight', () => {
  const row = noteRow('7', { bookId: openExample.result.book.id });
  /** The list of the highlights takes its time. */
  const openForNote = async () => {
    let answer!: () => void;
    const listed = new Promise<void>((done) => (answer = done));
    const other = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation(async (command: string, args: object) => {
      if (command !== 'annotations_list') return other(command, args);
      await listed;
      return { annotations: [row], books: [] };
    });
    bookWithText();
    visitNote(row.bookId, row.id);
    await open();
    return () => act(async () => (answer(), void (await new Promise((done) => setTimeout(done, 50)))));
  };
  afterEach(() => noteStore.reset());
  it('goes there once its place is known', async () => {
    const answer = await openForNote();
    expect(mocks.goTo).not.toHaveBeenCalled();
    await answer();
    expect(mocks.goTo).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sectionIndex: row.anchor.sectionIndex, charOffset: row.anchor.startChar }),
    );
  });
  it.each([
    ['has gone to a chapter', () => key('End', { ctrlKey: true })],
    ['reads on', () => key('PageDown')],
    [
      'has gone to a match on this page',
      async () => {
        await key('KeyF', { ctrlKey: true });
        await typeQuery('fox');
        mocks.rect.mockReturnValue({ left: 100, right: 120, top: 200, bottom: 220, marginLeft: 50 });
        await inField('Enter');
      },
    ],
  ])('stays where the reader is who %s meanwhile', async (_, go) => {
    const answer = await openForNote();
    await go();
    mocks.rect.mockReturnValue(null);
    mocks.goTo.mockClear();
    await answer();
    expect(mocks.goTo).not.toHaveBeenCalled();
  });
});

// ── notes, links and the context menu in the book ──
/** A section document in the reading surface, reported as loaded. */
async function loadSection(body: string): Promise<Document> {
  const frame = document.createElement('iframe');
  container.querySelector('.reader-mount')!.append(frame);
  const doc = frame.contentDocument!;
  doc.body.innerHTML = body;
  Object.assign((frame.contentWindow as unknown as { Range: typeof Range }).Range.prototype, { getBoundingClientRect: () => new DOMRect() }); // not in jsdom
  await act(async () => emit('load', { index: 1, doc }));
  return doc;
}
const popup = (role: string, label: string) =>
  [...document.querySelectorAll<HTMLElement>(role)].find((b) => b.textContent?.startsWith(label))!;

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

// ── The keyboard belongs to the text (DESIGN.md: focus is never on the page body) ──

const surface = () => container.querySelector<HTMLElement>('.reader-mount')!;
it('the text has the focus once the book is open, and again after a layout switch from inside it', async () => {
  // The renderer's frame, which takes the focus along when it goes.
  mocks.mount.mockImplementation(async (host) => {
    const frame = document.createElement('iframe');
    (host as HTMLElement).append(frame);
    mocks.destroy.mockImplementationOnce(() => frame.remove());
  });
  await open();
  expect(document.activeElement).toBe(surface());
  await act(async () => surface().querySelector('iframe')!.focus());
  await key('KeyM');
  expect(mocks.mount).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(surface());
});

it('a control that has the focus keeps it when the text arrives', async () => {
  let arrive = () => undefined as void;
  mocks.mount.mockImplementationOnce(() => new Promise<void>((done) => (arrive = done)));
  await open();
  const sidebar = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Sidebar toggle')!;
  sidebar.focus();
  await act(async () => arrive());
  expect(document.activeElement).toBe(sidebar);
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

it('Home and End keep to the chapter of the contents, not to its file', async () => {
  await open();
  await relocate({ sectionIndex: 0, charOffset: 50, progress: 0.1 });
  mocks.edge.mockClear();
  await key('End');
  expect(mocks.chapterEnd).toHaveBeenCalledWith({ index: 0, href: null }, { index: 1, href: null });
  await key('Home');
  expect(mocks.edge).toHaveBeenCalledExactlyOnceWith(0, 'start');
});

it('a tick stands beside the line of a long jump for a moment, and beside no other', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  try {
    mocks.rect.mockReturnValue({ left: 200, top: 100, right: 210, bottom: 120, marginLeft: 180 });
    const tick = () => container.querySelector<HTMLElement>('[data-arrival]');
    const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
    await open();
    await relocate(chars(12_000));
    await followLink(chars(12_100)); // a place in sight
    await wait(50);
    expect(tick()).toBeNull();
    await followLink(chars(60_000));
    await wait(50);
    expect(tick()?.style.cssText).toContain('left: 172px; top: 100px; height: 20px;');
    await wait(2400);
    expect(tick()).toBeNull();
    await relocate(chars(90_000)); // reading on
    await wait(50);
    expect(tick()).toBeNull();
    await key('Home');
    await relocate({ ...chars(0), sectionIndex: 0 }, 'goto');
    await wait(50);
    expect(tick()).toBeNull(); // the start of a chapter is plain to see
  } finally {
    vi.useRealTimers();
  }
});

it('after a jump to a kept passage the tick stands beside the passage, not at the top of the view', async () => {
  const { ReaderSession } = await import('./session/ReaderSession');
  bookWithText();
  const frame = controlledFrames();
  const session = new ReaderSession(openExample.result.book as BookRecord, container, { onBack: back });
  await act(async () => session.start());
  const passage = chars(60_000);
  const top = chars(59_800);
  // Out of sight before the jump, in the middle of the view after it.
  mocks.rect.mockImplementation((at: Locator) =>
    (mocks.getLocator() as Locator).charOffset === top.charOffset && at.charOffset >= top.charOffset
      ? { left: 200, top: (at.charOffset - top.charOffset) * 2, right: 210, bottom: (at.charOffset - top.charOffset) * 2 + 20, marginLeft: 180 }
      : null);
  await relocate(chars(12_000));
  await act(async () => session.goToPassage({ ...mocks.current, ...passage }));
  await relocate(top, 'goto');
  await frame();
  const { cue } = session.getState();
  session.dispose();
  expect(cue).toMatchObject({ top: 400, height: 20 });
});

it('the way back names its chapter', async () => {
  await open();
  await relocate({ sectionIndex: 0, charOffset: 12, progress: 0.12 });
  await followLink({ sectionIndex: 1, charOffset: 9000, progress: 0.9 });
  const pill = container.querySelector('[aria-label="Return to where you were"] button')!;
  expect(pill.getAttribute('title')).toContain('First chapter (Alt+');
});

it('a picture that an older version saved at 100% opens as that picture, not as the end of the book', async () => {
  const picture = { ...mocks.current, cfi: 'epubcfi(/6/4!/4/2)', charOffset: 0, progress: 1, snippet: '' };
  mocks.saved = picture;
  withBookmarks([{ ...mark('1', 0), locator: picture, progress: 1 }]);
  await open();
  const { progress } = mocks.mount.mock.calls[0]![3] as Locator;
  expect(progress).toBeLessThan(1);
  await relocate({ ...picture, progress }, 'mount');
  expect(container.textContent).not.toContain('End of book');
  await key('KeyB', { ctrlKey: true });
  expect(container.querySelector('ul[aria-label="Bookmarks"]')!.textContent).toContain('99%');
  expect(container.textContent).not.toContain('100%');
});

/** The next answer to `command` waits for the function returned; `before`: the work itself waits, too. */
const holding = (command: string, before = false) => {
  const original = mocks.invoke.getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  mocks.invoke.mockImplementation(async (name: string, args: never) => {
    if (name !== command) return original(name, args);
    if (before) await gate;
    const result = await original(name, args);
    await gate;
    return result;
  });
  return () => act(async () => release());
};
const inSight = { left: 260, right: 270, top: 200, bottom: 224, marginLeft: 100 };
/** Bookmarks within a screen of the reader's place are visible. */
const followView = () => mocks.rect.mockImplementation((at: Locator) => {
  const here = mocks.getLocator() as Locator;
  return at.charOffset >= here.charOffset && at.charOffset < here.charOffset + 500 ? inSight : null;
});

it('Ctrl+D belongs to the page it was pressed on, however long an earlier write takes', async () => {
  const left = bookmarkStore([mark('1', 100), mark('2', 9000), mark('3', 9100)]);
  followView();
  await open();
  await relocate(chars(100));
  const release = holding('bookmark_remove', true);
  await key('KeyD', { ctrlKey: true }); // removes the first one, slowly
  await relocate(chars(5000));
  await key('KeyD', { ctrlKey: true });
  await relocate(chars(9000)); // a page with two bookmarks
  await release();
  expect(left()).toEqual([5000, 9000, 9100]);
});
it('Ctrl+D twice on one page adds and removes, also while the first write is under way and the page moved a line', async () => {
  const left = bookmarkStore([]);
  followView();
  await open();
  await relocate(chars(5000));
  const release = holding('bookmark_add', true);
  await key('KeyD', { ctrlKey: true });
  await relocate(chars(4900));
  await key('KeyD', { ctrlKey: true });
  await release();
  expect(left()).toEqual([]);
});

/** A backend that moves the place and the bookmarks 100 characters on whenever a TXT gets new pages. */
const movingTxt = async (encoding = 'gb18030') => {
  const original = mocks.invoke.getMockImplementation()!;
  let prepared = 0;
  useSettings.setState({ settings: structuredClone(disk) }); // what the test before set is no change
  mocks.saved = { ...mocks.current, ...chars(1000) };
  mocks.invoke.mockImplementation(async (command: string, args: never) => {
    if (command === 'txt_prefs_set') return { encoding };
    if (command !== 'txt_prepare') return original(command, args);
    if (prepared++) mocks.saved = { ...mocks.saved!, ...chars(mocks.saved!.charOffset + 100) };
    return prepared > 1 ? { ...txtExample.result, encoding } : txtExample.result;
  });
  mocks.getLocator.mockReturnValue({ ...mocks.current, ...chars(1000) });
  await act(async () =>
    root.render(createElement(ReaderView, {
      book: { ...openExample.result.book, format: 'txt' } as BookRecord, onBack: back, onQuit: quit, saveRef,
    })));
};
const pickEncoding = async () => {
  await act(async () => button('Text encoding…').click());
  await act(async () => button('Pick test encoding').click());
};
it('leaving while a TXT gets its new pages keeps the place that moved with them', async () => {
  await movingTxt();
  mocks.mount.mockImplementationOnce(() => new Promise(() => undefined));
  await pickEncoding();
  expect(mocks.mount).toHaveBeenCalledTimes(2); // the new pages are not up yet
  await act(async () => saveRef.current!());
  expect(mocks.saved!.charOffset).toBe(1100);
});
it('leaving after the backend made the new pages, but before it answered, keeps it as well', async () => {
  await movingTxt();
  const release = holding('txt_prepare');
  await pickEncoding();
  await relocate(chars(1000), 'resize');
  await act(async () => saveRef.current!());
  expect(mocks.saved!.charOffset).toBe(1100);
  await release();
  expect((mocks.mount.mock.calls.at(-1)![3] as Locator).charOffset).toBe(1100);
});
it('reading on while a TXT is decoded anew: the offsets of the old text are not used in the new one', async () => {
  await movingTxt();
  const release = holding('txt_prepare');
  await pickEncoding();
  await relocate(chars(1040));
  await release();
  expect((mocks.mount.mock.calls.at(-1)![3] as Locator).charOffset).toBe(1100);
});
it('Ctrl+D while a TXT is decoded anew marks the place on the new pages', async () => {
  const left = bookmarkStore([]);
  await movingTxt();
  const release = holding('txt_prepare');
  await pickEncoding();
  await key('KeyD', { ctrlKey: true });
  expect(left()).toEqual([1000]); // stored at once, whatever happens to the book
  await release();
  expect(left()).toEqual([1100]);
});
it('a bookmark on a page that has no counterpart in the new text is taken back, and says so', async () => {
  const left = bookmarkStore([]);
  await movingTxt();
  const release = holding('txt_prepare');
  await pickEncoding();
  await relocate(chars(5000));
  await key('KeyD', { ctrlKey: true });
  await release();
  expect(left()).toEqual([]);
  expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringContaining('bookmark'), expect.anything());
});
/** A global setting changes how the open TXT is cut; the text stays the same. */
const recut = () => act(async () => {
  useSettings.getState().patch({ txt: { fallbackChunkChars: 5000 } });
  await useSettings.getState().flush();
});
it.each([['before', true], ['after', false]])(
  'Ctrl+D while a TXT is cut anew belongs to the page it was pressed on (%s the backend moved the places)',
  async (_, before) => {
    const left = bookmarkStore([mark('1', 9000)]);
    await movingTxt('utf-8');
    followView();
    const release = holding('txt_prepare', before);
    await recut();
    await relocate(chars(5000));
    await key('KeyD', { ctrlKey: true });
    await relocate(chars(9000)); // a page with a bookmark
    await release();
    expect(mocks.mount).toHaveBeenCalledTimes(2);
    expect(left()).toEqual([5000, 9000]);
  });
it('Ctrl+D on a bookmarked page while a TXT is cut anew removes that one', async () => {
  const left = bookmarkStore([mark('1', 5000), mark('2', 9000)]);
  await movingTxt('utf-8');
  followView();
  const release = holding('txt_prepare');
  await recut();
  await relocate(chars(5000));
  await key('KeyD', { ctrlKey: true });
  await relocate(chars(9000));
  await release();
  expect(left()).toEqual([9000]);
});
it('a bookmark made while a TXT is cut anew is kept when the book is closed before the new pages are up', async () => {
  const left = bookmarkStore([]);
  await movingTxt('utf-8');
  const release = holding('txt_prepare');
  await recut();
  await relocate(chars(5000));
  await key('KeyD', { ctrlKey: true });
  await key('KeyW', { ctrlKey: true });
  await act(async () => root.render(null));
  await release();
  expect(back).toHaveBeenCalledOnce();
  expect(left()).toEqual([5000]);
});
it('bookmarks that wait for a slow one are still written after the book is closed', async () => {
  const left = bookmarkStore([]);
  await open();
  const release = holding('bookmark_add', true);
  await relocate(chars(1000));
  await key('KeyD', { ctrlKey: true });
  await relocate(chars(5000));
  await key('KeyD', { ctrlKey: true });
  await relocate(chars(7000));
  await key('KeyD', { ctrlKey: true });
  await key('KeyD', { ctrlKey: true }); // and off again
  await act(async () => root.render(null));
  await release();
  expect(left()).toEqual([1000, 5000]);
});
it('a bookmark that could not be written says so, also when the book is closed by then', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await open();
  rejecting('bookmark_add');
  const release = holding('bookmark_add', true);
  await key('KeyD', { ctrlKey: true });
  await act(async () => root.render(null));
  await release();
  expect(mocks.toast.error).toHaveBeenCalledOnce();
});
it('a bookmark written after the backend moved the others gets its place on the new pages, down to the word', async () => {
  const rows: Bookmark[] = [];
  bookmarkStore(rows);
  await movingTxt('utf-8');
  const store = mocks.invoke.getMockImplementation()!;
  const [first] = txtExample.result.sections;
  const manifest = { ...txtExample.result, totalChars: 8000, sections: [
    { ...first, chars: 4000 }, { ...first, index: 1, title: 'Second', startChar: 4000, chars: 4000 },
  ] };
  mocks.invoke.mockImplementation(async (command: string, args: never) => (command === 'txt_prepare' ? manifest : store(command, args)));
  vi.stubGlobal('fetch', async () => new Response(`<h2>Second</h2><p>${'x'.repeat(1200)} the words of the page ${'y'.repeat(1700)}</p>`));
  const release = holding('txt_prepare');
  await recut();
  await relocate({ ...chars(5000), sectionIndex: 0, snippet: 'the words of the page' });
  await key('KeyD', { ctrlKey: true });
  await release();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ chapterTitle: 'Second', locator: { sectionIndex: 1, charOffset: 1207, globalCharOffset: 5207, snippet: 'the words of the page' } });
});
it('Ctrl+D at the end of a book that closes with a picture removes the bookmark an older version made there', async () => {
  const cfi = 'epubcfi(/6/4!/4/2)';
  const old = { ...mark('1', 0), locator: { ...mocks.current, cfi, charOffset: 0, progress: 1, snippet: '' }, progress: 1 };
  const left = bookmarkStore([old]);
  mocks.anchorCfi.mockReturnValue(cfi);
  const frame = controlledFrames();
  await open();
  await relocate({ cfi: null, charOffset: 0, progress: 1, snippet: '' });
  await frame();
  expect(button('Remove bookmark')).toBeDefined();
  await key('KeyD', { ctrlKey: true });
  expect(left()).toEqual([]);
  await key('KeyD', { ctrlKey: true });
  expect(left()).toEqual([0]);
});
it('a place that is stored late is moved with the new pages of its TXT, not written over them', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await movingTxt();
  const works = mocks.invoke.getMockImplementation()!;
  rejecting('position_save');
  await relocate(chars(2000));
  await act(async () => saveRef.current!());
  await act(async () => root.render(null));
  mocks.invoke.mockImplementation(works);
  await act(async () =>
    root.render(createElement(ReaderView, {
      book: { ...openExample.result.book, format: 'txt' } as BookRecord, onBack: back, onQuit: quit, saveRef,
    })));
  expect((mocks.mount.mock.calls.at(-1)![3] as Locator).charOffset).toBe(2100);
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
it('the end panel stays away when the reader goes back before it is up', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  await open();
  await relocate({ charOffset: 9000, progress: 1 });
  now = 1000;
  await act(async () => {
    emit('pastEnd', null);
    emit('relocate', { locator: { ...mocks.current, charOffset: 8000, progress: 0.8 }, reason: 'scroll' });
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 350)));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
