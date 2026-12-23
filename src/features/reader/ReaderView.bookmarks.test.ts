// @vitest-environment jsdom
import { act, createElement } from 'react';
import { expect, it, vi } from 'vitest';
import txtExample from '../../../contract/examples/txt_prepare.json';
import openExample from '../../../contract/examples/book_open.json';
import type { Bookmark, BookRecord } from '@contract/types';
import type { Locator } from '@contract/types';
import { useSettings } from '../../state/settingsStore';
import { ReaderView } from './ReaderView';
import { mocks } from './readerViewMocks';
import { root, container, saveRef, back, quit, open, key, emit, button, controlledFrames, relocate, rejecting, withBookmarks, mark, chars, bookWithText, loadSection, holding } from './readerViewHarness';

vi.mock('../../engine/book/epubSource', async () => (await import('./readerViewMocks')).epubSourceModule());
vi.mock('../../engine/renderers/createRenderer', async (original) => (await import('./readerViewMocks')).createRendererModule(original));
vi.mock('../../engine/input/smoothScroller', async () => (await import('./readerViewMocks')).smoothScrollerModule());
vi.mock('../../engine/locator', async (original) => (await import('./readerViewMocks')).locatorModule(original));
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
