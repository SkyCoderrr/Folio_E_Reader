// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { toast } from 'sonner';
import type { BookRecord } from '@contract/types';
import defaults from '../../contract/settings.defaults.json';
import { sampleBooks } from '../dev/sampleBooks';

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, (payload: unknown) => void>(),
  saves: [] as string[],
  annotationAdd: vi.fn(),
}));
vi.mock('../ipc/commands', async (original) => ({
  ...(await original<typeof import('../ipc/commands')>()),
  invoke: ipc.invoke,
  annotationAdd: ipc.annotationAdd,
  annotationRemove: async () => null,
}));
vi.mock('../ipc/events', () => ({
  listen: async (name: string, cb: (payload: unknown) => void) => {
    ipc.listeners.set(name, cb);
    return () => ipc.listeners.delete(name);
  },
}));
vi.mock('./dragDrop', () => ({ listenForBookDrops: async () => () => undefined }));
vi.mock('../ui/TitleBar', () => ({
  TitleBar: ({ actions }: { actions?: React.ReactNode }) => <header>title bar{actions}</header>,
}));
vi.mock('../features/reader/ReaderView', () => ({
  ReaderView: ({ book, openedAt, saveRef }: { book: BookRecord; openedAt: string | null; saveRef: RefObject<unknown> }) => {
    saveRef.current = async () => void ipc.saves.push(book.id);
    return <div data-reading-surface tabIndex={-1}>{`reading ${book.title}${openedAt ? ` at ${openedAt}` : ''}`}</div>;
  },
}));
vi.mock('./SettingsScreen', () => ({ SettingsScreen: () => <button>pane</button> }));
vi.mock('./StatsScreen', () => ({
  StatsScreen: () => <button onClick={back}>stats</button>,
}));
vi.mock('./NotesScreen', () => ({
  NotesScreen: ({ bookId, kept }: { bookId: string | null; kept?: NotesPlace }) => (
    <button
      onClick={() =>
        openBookFrom({ kind: 'notes', bookId, kept: { scope: null, filter: NO_FILTER, row: '7', top: 9 } }, books[1]!.id, '7')
      }
    >
      notes of {bookId ?? 'all'}
      {kept && ` at ${kept.top}`}
    </button>
  ),
}));

import MainApp from './MainApp';
import { noteEditor } from '../features/notes/noteEditor';
import { noteStore, removeWithUndo } from '../features/notes/noteStore';
import { noteRow } from '../features/notes/testRows';
import { NO_FILTER } from '../features/notes/noteText';
import { useLibrary } from '../state/libraryStore';
import { back, closeBook, here, openBookFrom, useNavigation, type NotesPlace } from '../state/navigation';
import { overlays } from '../state/overlayStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1200 });

const books = sampleBooks(1_000_000_000_000).slice(0, 5);
let openFiles: string[];
let failStart: boolean;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  openFiles = [];
  failStart = false;
  ipc.saves.length = 0;
  ipc.invoke.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    switch (name) {
      case 'settings_get':
        if (failStart) throw { code: 'IO_ERROR', message: 'disk' };
        return structuredClone(defaults);
      case 'boss_get_status':
        return { enabled: false, registered: false, shortcut: '', error: null };
      case 'app_info':
        return { libraryOffline: false };
      case 'app_take_open_files':
        return openFiles.splice(0);
      case 'library_list':
        return books;
      case 'stats_query':
        return { days: [], books: [], totals: { activeMs: 0, chars: 0 } };
      case 'book_open':
        return { book: books.find((b) => b.id === args.bookId), locator: null };
      default:
        return null;
    }
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  overlays.reset();
  useLibrary.setState(useLibrary.getInitialState());
  useNavigation.setState(useNavigation.getInitialState());
});
const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));
const start = async () => {
  await act(async () => root.render(<MainApp />));
  await settle();
};
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name,
  )!;
const imported = async (book: BookRecord) => {
  const { jobId } = ipc.invoke.mock.calls.filter(([n]) => n === 'library_import').at(-1)![1];
  await act(async () =>
    ipc.listeners.get('import://item')!({
      jobId,
      index: 0,
      total: 1,
      path: 'x',
      fileName: 'x',
      outcome: 'duplicate',
      book,
      error: null,
    }),
  );
  await settle();
};

it('a failed start keeps the title bar, says why and starts on a retry', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  failStart = true;
  await start();
  expect(host.textContent).toContain('title bar');
  expect(host.querySelector('[role=alert]')!.textContent).toContain('A file could not be read');
  expect(document.activeElement).toBe(button('Try again'));
  failStart = false;
  await act(async () => button('Try again').click());
  await settle();
  expect(host.textContent).toContain('5 books');
});

it('opens the book Folio was started with', async () => {
  openFiles = ['C:\\x\\three-body.txt'];
  await start();
  expect(ipc.invoke).toHaveBeenCalledWith('library_import', {
    jobId: expect.any(String),
    paths: ['C:\\x\\three-body.txt'],
  });
  await imported(books[1]!);
  expect(host.textContent).toContain(`reading ${books[1]!.title}`);
});

it('a file opened from Explorer saves the open book and replaces it, above Settings too', async () => {
  await start();
  await act(async () => void useLibrary.getState().open(books[2]!.id));
  await act(async () => ipc.listeners.get('tray://open-settings')!(null));
  expect(document.querySelector('[data-settings-screen]')).toBeTruthy();
  openFiles = ['C:\\x\\a.epub'];
  await act(async () => ipc.listeners.get('app://open-files')!(null));
  await imported(books[3]!);
  expect(ipc.saves).toEqual([books[2]!.id]);
  expect(host.textContent).toContain(`reading ${books[3]!.title}`);
  expect(document.querySelector('[data-settings-screen]')).toBeNull();
});

describe('while a dialog waits for its answer, what is asked for from outside the window waits too', () => {
  const at = () => [here(), useLibrary.getState().opened?.id];
  afterEach(() => void toast.dismiss());
  const ask = () => act(async () => overlays.open({ id: 'dialog', kind: 'modal' }));
  it.each<[string, () => Promise<unknown>]>([
    ['Settings in the tray', () => act(async () => ipc.listeners.get('tray://open-settings')!(null))],
    ['Library in the tray', () => act(async () => ipc.listeners.get('tray://open-library')!(null))],
  ])('%s', async (_, go) => {
    await start();
    await act(async () => void useLibrary.getState().open(books[2]!.id));
    const before = at();
    await ask();
    act(() => overlays.open({ id: 'a list over it', kind: 'modal', close: () => {} }));
    await go();
    await settle();
    expect(at()).toEqual(before);
    await act(async () => overlays.close('a list over it'));
    await press('KeyW', { ctrlKey: true }); // the dialog owns the keyboard
    expect(at()).toEqual(before);
    await act(async () => overlays.close('dialog'));
    await go();
    await settle();
    expect(at()).not.toEqual(before);
  });
  it('a book from Explorer: it is added, and a message says so', async () => {
    await start();
    for (const [waits, title] of [[false, books[3]!.title], [true, books[2]!.title]] as const) {
      await act(async () => void useLibrary.getState().open(books[2]!.id));
      if (waits) await ask();
      openFiles = ['C:\\x\\a.epub'];
      await act(async () => ipc.listeners.get('app://open-files')!(null));
      await imported(books[3]!);
      const { jobId } = ipc.invoke.mock.calls.filter(([n]) => n === 'library_import').at(-1)![1];
      await act(async () =>
        ipc.listeners.get('import://done')!({ jobId, total: 1, added: 0, duplicates: 1, unsupported: [], failed: [] }),
      );
      await settle();
      expect(host.textContent).toContain(`reading ${title}`);
      expect(document.body.textContent!.includes('is already in your library')).toBe(waits);
    }
  });
});

it('an empty library takes the focus when the statistics close', async () => {
  const invoke = ipc.invoke.getMockImplementation()!;
  ipc.invoke.mockImplementation(async (name: string, args: Record<string, unknown>) =>
    name === 'library_list' ? [] : invoke(name, args),
  );
  await start();
  await act(async () => button('Reading stats').click());
  button('stats').focus();
  await act(async () => button('stats').click());
  await settle();
  expect(document.activeElement).toBe(button('Add books'));
});

it('the library keeps its place while a book is open', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(5000); // all is in view
  await start();
  const box = () =>
    document.querySelector<HTMLElement>('[role=listbox]')!.parentElement!.parentElement!;
  await act(async () => {
    box().scrollTop = 300;
    box().dispatchEvent(new Event('scroll'));
    useLibrary.getState().setColumnSort({ key: 'format', dir: 'asc' });
  });
  await act(async () => void useLibrary.getState().open(books[1]!.id));
  await act(async () => useLibrary.getState().close());
  await settle();
  expect(box().scrollTop).toBe(300);
  expect(document.activeElement).toBe(document.querySelector('[role=listbox]'));
  expect(button('Sort: Format, A to Z')).toBeTruthy();
  expect(useLibrary.getState().selection).toEqual([books[1]!.id]);
});

it('focus is not lost with the shelf card of a book whose file is gone', async () => {
  await start();
  const card = document.querySelector<HTMLElement>('[data-continue]')!;
  const id = card.dataset.continue!;
  const invoke = ipc.invoke.getMockImplementation()!;
  ipc.invoke.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'book_open') throw { code: 'BOOK_FILE_MISSING', message: 'x' };
    if (name === 'library_list')
      return books.map((b) => (b.id === id ? { ...b, fileMissing: true } : b));
    return invoke(name, args);
  });
  card.focus();
  await act(async () => card.click());
  await settle();
  expect(document.querySelector('[role=dialog]')!.textContent).toContain('can’t be opened');
  expect(card.isConnected).toBe(false);
  await act(async () => button('Close').click());
  await settle();
  expect(document.activeElement).toBe(document.querySelector('[role=listbox]'));
});

it('hands the library the books that were added while the statistics were open, once', async () => {
  await start();
  await act(async () => button('Reading stats').click());
  await act(async () => useLibrary.setState({ reveal: { ids: [books[4]!.id] } }));
  await act(async () => useLibrary.getState().setSelection([books[4]!.id]));
  expect(useLibrary.getState().reveal).not.toBeNull();
  await act(async () => button('stats').click());
  await settle();
  expect(useLibrary.getState().reveal).toBeNull();
});

it('never offers to remove a book while its folder is unplugged, and notices when it is back', async () => {
  let offline = false;
  const invoke = ipc.invoke.getMockImplementation()!;
  ipc.invoke.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'app_info') return { libraryOffline: offline };
    if (name === 'book_open' && offline) throw { code: 'BOOK_FILE_MISSING', message: 'x' };
    return invoke(name, args);
  });
  await start();
  offline = true;
  await act(async () => void useLibrary.getState().open(books[1]!.id));
  await settle();
  const dialog = document.querySelector('[role=dialog]')!;
  expect(dialog.textContent).toContain('The library folder is unavailable');
  expect(button('Remove…')).toBeUndefined();
  expect(button('Try again')).toBeTruthy();
  await act(async () => button('Close').click());
  await settle();
  expect(host.textContent).toContain('books cannot be opened');
  offline = false; // plugged in again, and back to Folio
  await act(async () => void window.dispatchEvent(new Event('focus')));
  await settle();
  expect(host.textContent).not.toContain('books cannot be opened');
});

it('opens a book from the Notes screen at the highlight, once', async () => {
  await start();
  await act(async () => button('Notes').click());
  await act(async () => button('notes of all').click());
  await settle();
  expect(host.textContent).toContain(`reading ${books[1]!.title} at 7`);
  await act(async () => closeBook());
  await act(async () => void useLibrary.getState().open(books[1]!.id));
  expect(host.textContent).toContain(`reading ${books[1]!.title}`);
  expect(host.textContent).not.toContain('at 7');
});

it('goes to the highlight with Try again when its book did not open, and not at another time', async () => {
  await start();
  let fails = true;
  const respond = ipc.invoke.getMockImplementation()!;
  ipc.invoke.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'book_open' && fails) throw { code: 'IO_ERROR', message: '' };
    return respond(name, args);
  });
  await act(async () => button('Notes').click());
  await act(async () => button('notes of all').click());
  await settle();
  expect(host.textContent).toContain('notes of all');
  fails = false;
  await act(async () => button('Try again').click());
  await settle();
  expect(host.textContent).toContain(`reading ${books[1]!.title} at 7`);
  await act(async () => closeBook());
  fails = true;
  await act(async () => button('notes of all at 9').click());
  await settle();
  await act(async () => button('Close').click());
  fails = false;
  await act(async () => void useLibrary.getState().open(books[1]!.id));
  expect(host.textContent).toContain(`reading ${books[1]!.title}`);
  expect(host.textContent).not.toContain('at 7');
});

it('takes over the value that is being typed before it quits', async () => {
  await start();
  const field = document.body.appendChild(document.createElement('input'));
  const seen: string[] = [];
  field.addEventListener('blur', () => seen.push(field.value), { once: true });
  field.focus();
  field.value = '27';
  await act(async () => ipc.listeners.get('app://close-requested')!(null));
  await settle();
  expect(seen).toEqual(['27']);
  expect(ipc.invoke).toHaveBeenCalledWith('app_quit', {});
  field.remove();
});

const press = (code: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    for (const type of ['keydown', 'keyup'])
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true, ...init }),
      );
  });
const side = async (button: number) => {
  const e = new MouseEvent('mouseup', { button, bubbles: true, cancelable: true });
  await act(async () => void document.body.dispatchEvent(e));
  return e.defaultPrevented;
};

it('Back leads from a book to the screen it was opened from, as that was, and then to the library', async () => {
  await start();
  await act(async () => button('Notes').click());
  await act(async () => button('notes of all').click());
  await settle();
  expect(here()).toBe('book');
  await act(async () => (closeBook(), closeBook())); // a double click on the arrow is one step
  expect(host.textContent).toContain('notes of all at 9');
  await press('KeyW', { ctrlKey: true });
  expect(here()).toBe('library');
  await act(async () => button('Notes').click());
  expect(host.textContent).not.toContain(' at 9');
});

it('every way back does the same on every screen, and nothing in the library', async () => {
  await start();
  for (const name of ['Notes', 'Reading stats', 'Settings'])
    for (const go of [
      () => press('KeyW', { ctrlKey: true }),
      () => press('ArrowLeft', { altKey: true }),
      () => press('Escape'),
      () => side(3),
    ]) {
      await act(async () => button(name).click());
      expect(here()).not.toBe('library');
      await go();
      expect(here()).toBe('library');
    }
  expect(await side(3)).toBe(true); // never to the browser
  expect(await side(4)).toBe(true);
  expect(here()).toBe('library');
});

it('a book that takes the place of the open one takes over what is typed there', async () => {
  await start();
  await act(async () => void useLibrary.getState().open(books[2]!.id));
  const field = document.querySelector('[data-reading-surface]')!.appendChild(document.createElement('input'));
  const seen: string[] = [];
  field.addEventListener('blur', () => seen.push(field.value), { once: true });
  field.focus();
  field.value = '27';
  openFiles = ['C:\\x\\a.epub'];
  await act(async () => ipc.listeners.get('app://open-files')!(null));
  await imported(books[3]!);
  expect(useLibrary.getState().opened?.id).toBe(books[3]!.id);
  expect(seen).toEqual(['27']);
});

it('every way out of Settings takes over what is typed there, from the library and over a book', async () => {
  await start();
  for (const book of [null, books[1]!.id])
    for (const go of [
      () => press('KeyW', { ctrlKey: true }),
      () => press('Comma', { ctrlKey: true }),
      () => press('ArrowLeft', { altKey: true }),
      () => side(3),
      () => act(async () => ipc.listeners.get('tray://open-library')!(null)),
      async () => {
        openFiles = ['C:\\x\\a.epub'];
        await act(async () => ipc.listeners.get('app://open-files')!(null));
        await imported(books[3]!);
      },
    ]) {
      if (book) await act(async () => void useLibrary.getState().open(book));
      await act(async () => ipc.listeners.get('tray://open-settings')!(null));
      const field = document.querySelector('[data-settings-screen]')!.appendChild(document.createElement('input'));
      const seen: string[] = [];
      field.addEventListener('blur', () => seen.push(field.value), { once: true });
      field.focus();
      field.value = '850';
      await go();
      await settle();
      expect(here()).not.toBe('settings');
      expect(seen, `${book} ${go}`).toEqual(['850']);
      await act(async () => closeBook());
    }
});

// jsdom draws nothing: that this puts Settings over a note card (z-index 41) was seen in the browser.
it('the screen under Settings is a layer of its own', async () => {
  await start();
  await act(async () => void useLibrary.getState().open(books[2]!.id));
  await press('Comma', { ctrlKey: true });
  const settings = document.querySelector('[data-settings-screen]')!;
  const screen = document.querySelector('[data-reading-surface]')!.closest<HTMLElement>('[inert]')!;
  expect(settings.previousElementSibling).toBe(screen);
  expect(screen.style.isolation).toBe('isolate');
});

it('Ctrl+, opens Settings and closes it, back to where it was opened', async () => {
  await start();
  await act(async () => button('Notes').click());
  await press('Comma', { ctrlKey: true });
  expect(here()).toBe('settings');
  await act(async () => overlays.open({ id: 'dialog', kind: 'modal' }));
  await press('Comma', { ctrlKey: true });
  await press('KeyW', { ctrlKey: true });
  await side(3);
  expect(here()).toBe('settings');
  await act(async () => overlays.close('dialog'));
  await press('Comma', { ctrlKey: true });
  expect(here()).toBe('notes');
});

it('closing Settings gives the focus back to what had it', async () => {
  await start();
  button('Notes').focus();
  await press('Comma', { ctrlKey: true });
  button('pane').focus();
  await press('Comma', { ctrlKey: true });
  expect(here()).toBe('library');
  expect(document.activeElement).toBe(button('Notes'));
});

it('a book is not wanted any more after Escape, another screen or a dialog', async () => {
  await start();
  const respond = ipc.invoke.getMockImplementation()!;
  let answer: (() => void) | undefined;
  ipc.invoke.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'book_open') await new Promise<void>((resolve) => (answer = resolve));
    return respond(name, args);
  });
  const instead: [string, () => unknown][] = [
    ['library', () => press('Escape')],
    ['stats', () => button('Reading stats').click()],
    ['settings', () => button('Settings').click()],
    ['library', () => overlays.open({ id: 'dialog', kind: 'modal' })],
  ];
  for (const [place, act_] of instead) {
    await act(async () => void document.querySelector<HTMLElement>('[data-continue]')!.click());
    expect(useLibrary.getState().opening).not.toBeNull();
    await act(async () => void (await act_()));
    await act(async () => answer!());
    await settle();
    expect(here()).toBe(place);
    await act(async () => overlays.close('dialog'));
    if (place !== 'library') await press('Escape');
  }
  // What was open before is no reason, and its closing is none either.
  await act(async () => overlays.open({ id: 'menu', kind: 'modal' }));
  await act(async () => void document.querySelector<HTMLElement>('[data-continue]')!.click());
  await act(async () => overlays.close('menu'));
  await act(async () => answer!());
  await settle();
  expect(here()).toBe('book');
});

it('makes no highlight of a note card that is still empty when it quits', async () => {
  const add = vi.spyOn(noteStore, 'add').mockResolvedValue(noteRow('1'));
  await start();
  const { bookId, anchor, quote, prefix, suffix, color } = noteRow('1');
  await noteEditor.open({ add: { bookId, anchor, quote, prefix, suffix, color, note: null } });
  await act(async () => ipc.listeners.get('app://close-requested')!(null));
  await settle();
  expect(ipc.invoke).toHaveBeenCalledWith('app_quit', {});
  expect(add).not.toHaveBeenCalled();
  noteEditor.discard();
});

it('saves the note that is being written before it quits, and stays once when that fails', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const quits = () => ipc.invoke.mock.calls.filter(([n]) => n === 'app_quit').length;
  const update = vi.spyOn(noteStore, 'update').mockRejectedValue({ code: 'DB_ERROR', message: '' });
  await start();
  await noteEditor.open({ row: noteRow('1') });
  noteEditor.edit({ text: 'Typed' });
  const before = quits();
  const close = async () => {
    await act(async () => ipc.listeners.get('app://close-requested')!(null));
    await settle();
  };
  await close();
  expect(update).toHaveBeenCalledWith('1', { note: 'Typed' }, { from: null });
  expect(quits()).toBe(before);
  expect(document.body.textContent).toContain('close Folio again to quit without it');
  // Its book may not be open: the message itself has the words.
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  await act(async () => button('Copy note').click());
  expect(writeText).toHaveBeenCalledWith('Typed');
  // The native side ends the app in 3 s without an answer: this one keeps it open.
  const kept = () => ipc.invoke.mock.calls.filter(([n]) => n === 'app_quit_cancel').length;
  expect(kept()).toBe(1);
  // The second click of a double click, or Alt+F4 held down, is no answer to the warning.
  await close();
  expect([quits(), kept()]).toEqual([before, 2]);
  const now = performance.now();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(now + 2000);
  // More was typed: that has not been spoken of.
  noteEditor.edit({ text: 'Typed more' });
  await close();
  expect([quits(), kept()]).toEqual([before, 3]);
  clock.mockReturnValue(now + 4000);
  await close();
  expect([quits(), kept()]).toEqual([before + 1, 3]);
  clock.mockRestore();
  noteEditor.discard();
});

it('takes a close request that comes while the last one is being called off', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(noteStore, 'update').mockRejectedValue({ code: 'DB_ERROR', message: '' });
  await start();
  await noteEditor.open({ row: noteRow('1') });
  noteEditor.edit({ text: 'Typed' });
  const ask = () => ipc.listeners.get('app://close-requested')!(null);
  let asked = 0;
  const respond = ipc.invoke.getMockImplementation()!;
  ipc.invoke.mockImplementation(async (name: string, args: unknown) => {
    if (name !== 'app_quit_cancel') return respond(name, args);
    if (!asked++) ask(); // before the first answer has come back
    return null;
  });
  await act(async () => ask());
  await settle();
  expect(asked).toBe(2);
  noteEditor.discard();
});

it('says that what is typed in a dialog is not applied before it quits', async () => {
  await start();
  const quits = () => ipc.invoke.mock.calls.filter(([n]) => n === 'app_quit').length;
  const before = quits();
  const close = async () => {
    await act(async () => ipc.listeners.get('app://close-requested')!(null));
    await settle();
  };
  let typed: string | false = 'a pattern';
  await act(async () => overlays.open({ id: 'dialog', kind: 'modal', unsaved: () => typed }));
  await close();
  expect(quits()).toBe(before);
  expect(document.body.textContent).toContain('Your changes in this dialog are not applied yet');
  const now = performance.now();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(now + 2000);
  typed = 'another pattern';
  await close();
  expect(quits()).toBe(before);
  clock.mockReturnValue(now + 4000);
  await close();
  expect(quits()).toBe(before + 1);
  clock.mockRestore();
});

it('saves the note when Windows ends the session, and stays open', async () => {
  const update = vi.spyOn(noteStore, 'update').mockResolvedValue(noteRow('1', { note: 'Typed' }));
  await start();
  await noteEditor.open({ row: noteRow('1') });
  noteEditor.edit({ text: 'Typed' });
  ipc.invoke.mockClear();
  await act(async () => ipc.listeners.get('app://session-ending')!(null));
  await settle();
  expect(update).toHaveBeenCalledWith('1', { note: 'Typed' }, { from: null });
  expect(ipc.invoke).not.toHaveBeenCalledWith('app_quit', {});
});

describe('closing while notes are written', () => {
  const dbError = { code: 'DB_ERROR', message: '' };
  /** What Folio answered since `begin`: quit or stay. */
  const answers = () =>
    ipc.invoke.mock.calls.flatMap(([n]) =>
      n === 'app_quit' ? ['quit'] : n === 'app_quit_cancel' ? ['stay'] : [],
    );
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const close = async (ms: number) => {
    await act(async () => ipc.listeners.get('app://close-requested')!(null));
    await pass(ms);
  };
  const begin = async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await start();
    ipc.invoke.mockClear();
    vi.useFakeTimers();
  };
  /** A note whose save answers after `ms`. */
  const slow = async (ms: number, works = true) => {
    vi.spyOn(noteStore, 'update').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, ms));
      if (!works) throw dbError;
      return noteRow('1', { note: 'Typed' });
    });
    await noteEditor.open({ row: noteRow('1') });
    noteEditor.edit({ text: 'Typed' });
  };
  /** Undo of a removed note is clicked; it answers after `ms`. */
  const undo = async (ms: number, works = true) => {
    ipc.annotationAdd.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, ms));
      if (!works) throw dbError;
      return noteRow('9', { note: 'Only copy' });
    });
    await act(async () => removeWithUndo(noteRow('1', { note: 'Only copy' })));
    await pass(50);
    await act(async () => button('Undo').click());
  };
  afterEach(async () => {
    noteEditor.discard();
    await pass(60_000); // the slowest save is over: the editor writes one at a time
    toast.dismiss();
    await pass(1000);
    vi.useRealTimers();
    noteStore.reset();
  });

  it('waits for a save that is only slow, within what the native side allows', async () => {
    await begin();
    await slow(2000);
    await close(1900);
    expect(answers()).toEqual([]);
    await pass(200);
    expect(answers()).toEqual(['quit']);
  });
  it('is called off when that takes longer, and goes on once it is saved', async () => {
    await begin();
    await slow(4000);
    await close(2900);
    expect(answers()).toEqual(['stay']);
    expect(document.body.textContent).toContain('still being saved');
    expect(document.body.textContent).not.toContain('could not be saved');
    await pass(1200);
    expect(answers()).toEqual(['stay', 'quit']);
    await pass(1000);
    expect(document.body.textContent).not.toContain('still being saved');
  });
  it('says that it could not be saved only when that is so, and stays then', async () => {
    await begin();
    await slow(4000, false);
    await close(2900);
    expect(document.body.textContent).not.toContain('could not be saved');
    await pass(1200);
    expect(document.body.textContent).toContain('Your note could not be saved. Copy it');
    expect(button('Stay open')).toBeUndefined();
    await pass(3000);
    expect(answers()).toEqual(['stay']);
  });
  it('stays when that is asked for while it is saved', async () => {
    await begin();
    await slow(4000);
    await close(2900);
    await act(async () => button('Stay open').click());
    await pass(3000);
    expect(answers()).toEqual(['stay']);
  });
  it('ends all the same with a second close, however long a save takes', async () => {
    await begin();
    await slow(60_000);
    await close(4000);
    await close(2900);
    expect(answers()).toEqual(['stay', 'quit']);
  });
  it('waits for a note that Undo is bringing back', async () => {
    await begin();
    await undo(500);
    await close(400);
    expect(answers()).toEqual([]);
    await pass(200);
    expect(answers()).toEqual(['quit']);
  });
  it('is called off once for a note that Undo could not bring back', async () => {
    await begin();
    await undo(10, false);
    await pass(300);
    await close(300);
    expect(answers()).toEqual(['stay']);
    expect(document.body.textContent).toContain('What you removed could not be restored.');
    await pass(1500);
    await close(300);
    expect(answers()).toEqual(['stay', 'quit']);
  });
  it('offers another try with that warning, and closes when it worked', async () => {
    await begin();
    await undo(10, false);
    await pass(300);
    await close(300);
    ipc.annotationAdd.mockResolvedValue(noteRow('9', { note: 'Only copy' }));
    const warning = [...document.querySelectorAll('[data-sonner-toast]')].find((t) =>
      t.textContent!.startsWith('What you removed'),
    )!;
    await act(async () => warning.querySelector<HTMLElement>('[data-action]')!.click());
    await pass(500); // React shows the messages leaving at the end of the first
    await pass(500);
    expect(noteStore.get('1')).toMatchObject({ id: '9' });
    expect(document.querySelectorAll('[data-sonner-toast]')).toHaveLength(0);
    await close(300);
    expect(answers()).toEqual(['stay', 'quit']);
  });
});
