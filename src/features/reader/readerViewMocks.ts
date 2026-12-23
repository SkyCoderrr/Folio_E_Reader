/**
 * The fakes behind the ReaderView tests. Each test file names them in its own vi.mock calls (the
 * mocks are per file) and loads them from inside the factory, so nothing here may import a module
 * that is mocked.
 */
import { createElement } from 'react';
import { vi } from 'vitest';
import type { Locator } from '@contract/types';

export const mocks = {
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
  stop: vi.fn(),
  wheel: vi.fn(),
  unsubscribe: vi.fn(),
  getLocator: vi.fn(),
  settle: vi.fn(),
  /** Under way until a test reports the arrival (relocate 'goto'), like a section that is loading. */
  goTo: vi.fn<(...args: unknown[]) => Promise<void>>(() => new Promise(() => undefined)),
  /** Characters a page turn moves: how the renderer below measures distances. */
  pageChars: 1000,
  atEnd: false,
  effectivePages: 1,
  minSpread: vi.fn(),
  barsKept: vi.fn(),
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
};

type Original = <T = unknown>() => Promise<T>;
export const epubSourceModule = () => ({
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
});
export const createRendererModule = async (original: Original) => ({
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
      settle = mocks.settle;
      on = (name: string, cb: (event: never) => void) => {
        mocks.events.set(name, cb);
        return mocks.unsubscribe;
      };
      goTo = (target: unknown) => mocks.goTo(target);
      setMinSpreadWidth = mocks.minSpread;
      setBarsKept = mocks.barsKept;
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
});
export const smoothScrollerModule = () => ({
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
});
export const tauriCoreModule = () => ({ convertFileSrc: (path: string) => `asset:${path}` });
export const commandsModule = async (original: Original) => ({
  ...(await original<typeof import('../../ipc/commands')>()),
  invoke: mocks.invoke,
  annotationsList: (bookId: string | null) => mocks.invoke('annotations_list', { bookId }),
});
export const eventsModule = () => ({
  listen: async (name: string, cb: () => void) => {
    mocks.listeners.set(name, cb);
    return () => mocks.listeners.delete(name);
  },
});
export const useWindowStateModule = () => ({
  useWindowState: () => mocks.window,
  windowState: { get: () => mocks.window, subscribe: () => () => undefined },
});
export const titleBarModule = () => ({ TitleBar: () => null });
export const toasterModule = () => ({ Toaster: () => null });
export const sonnerModule = () => ({ toast: mocks.toast });
export const webviewModule = () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (cb: typeof mocks.drop) => {
      mocks.drop = cb;
      return mocks.stopDrop;
    },
  }),
});
export const readerChromeModule = () => ({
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
});
export const txtDialogsModule = async (original: Original) => ({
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
});
