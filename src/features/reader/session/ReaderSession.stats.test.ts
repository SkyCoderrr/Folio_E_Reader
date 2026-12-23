// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BookRecord, Locator } from '@contract/types';
import openExample from '../../../../contract/examples/book_open.json';
import defaults from '../../../../contract/settings.defaults.json';
import { useSettings } from '../../../state/settingsStore';
import { ReaderSession } from './ReaderSession';

/** What the session makes of page turns, from the renderer's report to the saved reading session. */
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), goTo: vi.fn(async () => undefined), events: new Map<string, (e: unknown) => void>() }));
vi.mock('../../../ipc/commands', async (original) => ({
  ...(await original<typeof import('../../../ipc/commands')>()),
  invoke: mocks.invoke,
}));
vi.mock('../../../ipc/events', () => ({ listen: async () => () => undefined }));
vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (path: string) => path }));
vi.mock('../../../engine/book/epubSource', () => ({
  epubSource: async () => ({
    sections: [{ id: 'one', size: 1000 }, { id: 'two', size: 3000 }],
    toc: [],
    resolveHref: () => null,
    metadata: { title: 'Alice', language: 'en' },
    destroy: () => undefined,
  }),
}));
const at = (n: number): Locator => ({
  sectionIndex: 0, charOffset: n, globalCharOffset: n, cfi: null, progress: n / 200_000, snippet: 'Alice was',
});
vi.mock('../../../engine/renderers/createRenderer', async (original) => ({
  ...(await original<typeof import('../../../engine/renderers/createRenderer')>()),
  createRenderer: () => ({
    // Everything the session asks of a renderer besides its place and size does nothing here.
    renderer: new Proxy(
      {
        kind: 'paged',
        loading: false,
        sectionCount: 2,
        mount: async () => undefined,
        goTo: mocks.goTo,
        on: (name: string, cb: (e: unknown) => void) => {
          mocks.events.set(name, cb);
          return () => undefined;
        },
        getLocator: () => at(0),
        getLocatorRect: () => null,
        getViewportHeight: () => 800,
        getEffectivePagesPerView: () => 1,
        isAtEnd: () => false,
      } as Record<string, unknown>,
      { get: (target, key: string) => (key in target ? target[key] : () => undefined) },
    ),
  }),
}));

let session: ReaderSession;
let host: HTMLElement;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  useSettings.setState({ loaded: false });
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === 'settings_get') return structuredClone(defaults);
    if (command === 'book_open') return { ...openExample.result, statsSeed: { activeMs: 0, chars: 0, charsPerMin: null } };
    if (command === 'chapters_read_get') return { chapterKeys: [] };
    return command === 'bookmarks_list' ? [] : null;
  });
  host = document.createElement('div');
  Object.defineProperty(host, 'clientWidth', { value: 1280 });
  document.body.append(host);
  session = new ReaderSession(openExample.result.book as BookRecord, host, { onBack: () => undefined });
  session.start();
  await vi.advanceTimersByTimeAsync(100);
  mocks.events.get('relocate')!({ locator: at(0), reason: 'goto' });
});
afterEach(() => {
  session.dispose();
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function counted(chars: number, everyMs: number) {
  for (let i = 1; i <= 10; i++) {
    await vi.advanceTimersByTimeAsync(everyMs);
    window.dispatchEvent(new Event('pointermove'));
    mocks.events.get('relocate')!({ locator: at(i * chars), reason: 'scroll' });
  }
  await session.save();
  const saved = mocks.invoke.mock.calls.filter(([command]) => command === 'stats_session_save');
  return saved.reduce((n, [, args]) => n + (args as { session: { charsRead: number } }).session.charsRead, 0);
}

// 1430 characters: a full screen of Alice's Adventures in Wonderland at 1280x800, measured.
it('counts every full page of English that was read', async () => {
  expect(await counted(1430, 25_000)).toBe(14_300);
});
it('counts neither pages flipped through nor several pages at once', async () => {
  expect(await counted(1430, 1000)).toBe(0);
  mocks.invoke.mockClear();
  mocks.events.get('relocate')!({ locator: at(0), reason: 'goto' });
  expect(await counted(4300, 25_000)).toBe(0);
});
it('goes to a highlight only once its place is known, and not when the reader went elsewhere', async () => {
  const found = { ...at(0), sectionIndex: 1, charOffset: 40 };
  let tell: (at: Locator | null) => void = () => undefined;
  vi.spyOn(session.notes, 'locatorOf').mockReturnValue(null);
  vi.spyOn(session.notes, 'whenPlaced').mockImplementation(() => new Promise((done) => (tell = done)));
  mocks.goTo.mockClear();
  session.openNote('1');
  await vi.advanceTimersByTimeAsync(50);
  expect(mocks.goTo).not.toHaveBeenCalled();
  tell(found);
  await vi.advanceTimersByTimeAsync(50);
  expect(mocks.goTo).toHaveBeenCalledOnce();
  expect(mocks.goTo.mock.lastCall).toMatchObject([found, { aborted: false }]);
  session.openNote('1');
  session.goToProgress(0.5);
  await vi.advanceTimersByTimeAsync(50);
  mocks.goTo.mockClear();
  tell(found);
  await vi.advanceTimersByTimeAsync(50);
  expect(mocks.goTo).not.toHaveBeenCalled();
});

it('a note stays beside its passage when the text is laid out anew, not when it is read on', () => {
  const layout = () => session.notes.getState().layout;
  const before = layout();
  mocks.events.get('relocate')!({ locator: at(2000), reason: 'scroll' });
  expect(layout()).toBe(before);
  mocks.events.get('relocate')!({ locator: at(2000), reason: 'style' });
  expect(layout()).toBe(before + 1);
});
