// @vitest-environment jsdom
import { act, createElement } from 'react';
import { expect, it, vi } from 'vitest';
import txtExample from '../../../contract/examples/txt_prepare.json';
import openExample from '../../../contract/examples/book_open.json';
import type { BookRecord } from '@contract/types';
import type { Locator } from '@contract/types';
import { useSettings } from '../../state/settingsStore';
import { mergePatch } from '../../state/appearance';
import type { Settings, SettingsPatch } from '@contract/types';
import { ReaderView } from './ReaderView';
import { createRenderer } from '../../engine/renderers/createRenderer';
import MainApp from '../../app/MainApp';
import { useLibrary } from '../../state/libraryStore';
import { epubSource } from '../../engine/book/epubSource';
import * as epubMeasurements from '../../engine/book/epubMeasurements';
import { mocks } from './readerViewMocks';
import { root, container, saveRef, back, quit, disk, open, key, button, relocate, rejecting, withBookmarks, mark, chars, surface, writeDisk } from './readerViewHarness';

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
it('N9: global TXT setting edits made in Settings re-split once, when the reader resumes', async () => {
  let prepares = 0;
  mocks.invoke.mockImplementation(async (command: string, args: { patch?: SettingsPatch }) => {
    if (command === 'settings_get') return structuredClone(disk);
      if (command === 'book_open') return openExample.result;
    if (command === 'settings_patch') {
      writeDisk(mergePatch(disk, args.patch));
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
