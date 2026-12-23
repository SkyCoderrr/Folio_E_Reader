/** What the ReaderView test files share: a fresh app around the reader for every test, and helpers. */
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import openExample from '../../../contract/examples/book_open.json';
import type { Bookmark, BookRecord } from '@contract/types';
import type { RendererEventMap } from '../../engine/renderers/Renderer';
import type { Locator } from '@contract/types';
import { useSettings } from '../../state/settingsStore';
import { mergePatch, prune } from '../../state/appearance';
import type { Settings, SettingsPatch } from '@contract/types';
import defaults from '../../../contract/settings.defaults.json';
import { ReaderView } from './ReaderView';
import { useLibrary } from '../../state/libraryStore';
import { useNavigation, useNavigationKeys } from '../../state/navigation';
import { epubSource } from '../../engine/book/epubSource';
import { overlays } from '../../state/overlayStore';
import { closedHistories } from './session/jumpHistory';
import { unsavedPlaces } from '../../engine/locator';
import { mocks } from './readerViewMocks';

export let root: Root;
export let container: HTMLDivElement;
export const saveRef = { current: null as (() => Promise<void>) | null };
export const back = vi.fn(),
  quit = vi.fn();
export let disk: Settings;
/** For a fake that replaces the stored settings: an imported binding cannot be assigned. */
export const writeDisk = (next: Settings) => (disk = next);
beforeEach(() => {
  disk = structuredClone(defaults) as Settings;
  useSettings.setState(useSettings.getInitialState());
  useLibrary.setState({ opened: null, openedData: null, books: [], selection: [], query: '', formatFilter: 'all' });
  // Not only the calls: what one test made a fake do must not reach the next one.
  vi.resetAllMocks();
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
      args: { locator?: Locator; patch?: SettingsPatch },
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
/** The reader in the app: MainApp has the keys of every screen, and says when Settings covers the book. */
function App(props: ComponentProps<typeof ReaderView>) {
  useNavigationKeys(quit);
  return createElement(ReaderView, { ...props, suspended: useNavigation().settings });
}
/** `openedAt`: the highlight it is opened for. */
export async function open(openedAt?: string) {
  const book = openExample.result.book as BookRecord;
  useLibrary.setState({ opened: book });
  await act(async () => root.render(createElement(App, { book, openedAt, onBack: back, onQuit: quit, saveRef })));
}
export async function key(code: string, extra = {}) {
  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...extra }),
    );
    window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true, ...extra }));
  });
}

export function emit<K extends keyof RendererEventMap>(name: K, event: RendererEventMap[K]) {
  mocks.events.get(name)?.(event as never);
}
export const button = (label: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
export const sidebar = () => container.querySelector('aside[aria-label="Contents"]')!;

export function controlledFrames() {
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

// ── Reader shell: leaving, jumps, sidebar, end of book, opening and failure ──
export const relocate = (at: Partial<Locator>, reason: RendererEventMap['relocate']['reason'] = 'scroll') => {
  const locator = { ...mocks.current, ...at };
  mocks.getLocator.mockReturnValue(locator);
  return act(async () => emit('relocate', { locator, reason }));
};
/** A link in the text is followed, and the place arrives. */
export const followLink = async (at: Partial<Locator>) => {
  const doc = await loadSection('<a href="two">see there</a>');
  await act(async () => doc.querySelector('a')!.click());
  await relocate(at, 'goto');
};
export const rejecting = (command: string, error: unknown = { code: 'DB_ERROR', message: 'disk' }) => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (name: string, args: never) => {
    if (name === command) throw error;
    return original(name, args);
  });
};

export const backPill = () => [...container.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Back to 1'));

export const withBookmarks = (rows: Bookmark[]) => {
  const original = mocks.invoke.getMockImplementation()!;
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) =>
    command === 'bookmarks_list' ? rows : original(command, args as never));
};
export const mark = (id: string, charOffset: number): Bookmark => ({
  id, bookId: openExample.result.book.id, locator: { ...mocks.current, charOffset }, progress: 0.4,
  chapterTitle: 'Chapter', snippet: id, createdAt: 1,
});

export const chars = (n: number): Partial<Locator> => ({ sectionIndex: 1, charOffset: n, globalCharOffset: n, progress: n / 100_000 });

// ── search in the book ──
export const bodies = ['<p>a fox</p>', '<p>one fox and two foxes</p>'];
export const bookWithText = () =>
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
export const field = () => container.querySelector<HTMLInputElement>('[role="searchbox"]');
/** Waits for what the search shows, however long that takes on a busy computer. */
const untilSearch = (shown: () => void) => vi.waitFor(() => act(async () => shown()), { timeout: 4000 });
export const searchEnded = () =>
  untilSearch(() => expect(sidebar().querySelector('[aria-busy]')?.getAttribute('aria-busy')).toBe('false'));
export const firstMatch = () => untilSearch(() => expect(sidebar().querySelector('[data-row]')).not.toBeNull());
export const typeQuery = async (query: string, until = searchEnded) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), query);
    field()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await until();
};
export const inField = (key: string) =>
  act(async () => void field()!.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true })));
export const tabNow = () => container.querySelector('[role="tab"][aria-selected="true"]')?.textContent;

/** A section document in the reading surface, reported as loaded. */
export async function loadSection(body: string): Promise<Document> {
  const frame = document.createElement('iframe');
  container.querySelector('.reader-mount')!.append(frame);
  const doc = frame.contentDocument!;
  doc.body.innerHTML = body;
  Object.assign((frame.contentWindow as unknown as { Range: typeof Range }).Range.prototype, { getBoundingClientRect: () => new DOMRect() }); // not in jsdom
  await act(async () => emit('load', { index: 1, doc }));
  return doc;
}
export const popup = (role: string, label: string) =>
  [...document.querySelectorAll<HTMLElement>(role)].find((b) => b.textContent?.startsWith(label))!;

// ── The keyboard belongs to the text (DESIGN.md: focus is never on the page body) ──

export const surface = () => container.querySelector<HTMLElement>('.reader-mount')!;

/** The next answer to `command` waits for the function returned; `before`: the work itself waits, too. */
export const holding = (command: string, before = false) => {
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
