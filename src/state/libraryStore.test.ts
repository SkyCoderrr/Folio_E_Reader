import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  BookRecord,
  ImportDonePayload,
  ImportItemPayload,
  LibraryImportArgs,
  Settings,
  SettingsPatch,
} from '@contract/types';
import defaults from '../../contract/settings.defaults.json';
import example from '../../contract/examples/book_open.json';
import { createSettingsStore } from './settingsStore';
import { createLibraryStore } from './libraryStore';
import { importSummary, moveSummary, type ImportReport } from './importSummary';
import { mergePatch } from './appearance';
import { takeNoteVisit } from '../features/notes/noteVisit';

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: vi.fn(),
  error: vi.fn(),
  loading: vi.fn(),
  dismiss: vi.fn(),
  item: undefined as ((p: ImportItemPayload) => void) | undefined,
  done: undefined as ((p: ImportDonePayload) => void) | undefined,
  changed: undefined as ((p: null) => void) | undefined,
  stop: vi.fn(),
}));
vi.mock('../ipc/commands', async (original) => ({
  ...(await original<typeof import('../ipc/commands')>()),
  invoke: ipc.invoke,
}));
vi.mock('../ipc/events', () => ({
  listen: async (name: string, cb: never) => {
    if (name === 'import://item') ipc.item = cb;
    if (name === 'import://done') ipc.done = cb;
    if (name === 'library://changed') ipc.changed = cb;
    return ipc.stop;
  },
}));
vi.mock('../ui/returnFocus', () => ({ returnFocus: () => undefined }));
vi.mock('sonner', () => ({
  toast: Object.assign(ipc.toast, { error: ipc.error, loading: ipc.loading, dismiss: ipc.dismiss }),
}));
const book = example.result.book as BookRecord;
let disk: Settings;
let books: BookRecord[];
let settings: ReturnType<typeof createSettingsStore>;
let store: ReturnType<typeof createLibraryStore>;
let stop: () => void;
const item = (jobId: string): ImportItemPayload => ({
  jobId,
  index: 0,
  total: 1,
  path: book.filePath,
  fileName: book.fileName,
  outcome: 'added',
  book,
  error: null,
});
const done = (jobId: string): ImportDonePayload => ({
  jobId,
  total: 1,
  added: 1,
  duplicates: 0,
  unsupported: [],
  failed: [],
});
beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  books = [];
  disk = structuredClone(defaults) as Settings;
  ipc.invoke.mockImplementation(
    async (name: string, args: { patch?: SettingsPatch; bookIds?: string[] }) => {
      if (name === 'settings_get') return structuredClone(disk);
      if (name === 'settings_patch') {
        disk = mergePatch(disk, args.patch);
        return structuredClone(disk);
      }
      if (name === 'library_list') return [...books];
      if (name === 'book_open') return example.result;
      if (name === 'library_remove') return { removedIds: args.bookIds, fileErrors: [], keptFiles: [] };
      return null;
    },
  );
  settings = createSettingsStore();
  store = createLibraryStore(settings);
  stop = await store.getState().connect();
  await settings.getState().load();
});
afterEach(() => {
  stop();
  vi.clearAllTimers();
  vi.useRealTimers();
});
it('registers listeners before import, applies items immediately and refreshes/toasts on done before acceptance resolves', async () => {
  let release!: () => void;
  ipc.invoke.mockImplementationOnce((_name: string, args: LibraryImportArgs) => {
    expect(ipc.item).toBeTypeOf('function');
    ipc.item!(item(args.jobId));
    expect(store.getState().books).toEqual([book]);
    expect(store.getState().importing).toEqual({ done: 1, total: 1 });
    books = [book];
    ipc.done!(done(args.jobId));
    return new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  const importing = store.getState().importPaths([book.filePath]);
  expect(store.getState().importing).toBeNull();
  release();
  await importing;
  expect(store.getState().books).toEqual([book]);
  expect(ipc.invoke).toHaveBeenCalledWith('library_list', {});
  expect(ipc.toast).toHaveBeenCalledWith(`Added “${book.title}”`, undefined);
});
it('picker cancellation does not import; selected paths get a unique job id and rejected jobs clear progress', async () => {
  ipc.invoke.mockResolvedValueOnce([]);
  await store.getState().pickAndImport();
  expect(ipc.invoke.mock.calls.filter(([name]) => name === 'library_import')).toHaveLength(0);
  ipc.invoke.mockResolvedValueOnce([book.filePath]);
  await store.getState().pickAndImport();
  expect(ipc.invoke).toHaveBeenCalledWith('library_import', {
    jobId: expect.any(String),
    paths: [book.filePath],
  });
  ipc.done!(done(ipc.invoke.mock.calls.find(([name]) => name === 'library_import')![1].jobId));
  ipc.invoke.mockRejectedValueOnce(new Error('DB unavailable'));
  await expect(store.getState().importPaths([book.filePath])).rejects.toThrow('DB unavailable');
  expect(store.getState().importing).toBeNull();
});
it('removes only acknowledged ids and clears their selection', async () => {
  books = [book];
  await store.getState().refresh();
  store.getState().setSelection([book.id]);
  await store.getState().remove([book.id]);
  expect(ipc.invoke).toHaveBeenCalledWith('library_remove', { bookIds: [book.id] });
  expect(store.getState().books).toEqual([]);
  expect(store.getState().selection).toEqual([]);
});
it('persists view/sort/direction/filter through the serialized settings writer while keeping search/format in memory', async () => {
  store.getState().setView('list');
  store.getState().setSort('title', 'asc');
  store.getState().setFilter('reading');
  store.getState().setQuery('Tale');
  store.getState().setFormatFilter('epub');
  await settings.getState().flush();
  expect(disk.library).toMatchObject({
    view: 'list',
    sort: 'title',
    sortDir: 'asc',
    filter: 'reading',
  });
  const reloadedSettings = createSettingsStore();
  await reloadedSettings.getState().load();
  const reopened = createLibraryStore(reloadedSettings);
  expect(reopened.getState()).toMatchObject({
    view: 'list',
    sort: 'title',
    sortDir: 'asc',
    filter: 'reading',
    query: '',
    formatFilter: 'all',
  });
  expect(ipc.invoke).toHaveBeenCalledWith('settings_patch', {
    patch: { library: { view: 'list', sort: 'title', sortDir: 'asc', filter: 'reading' } },
  });
});
it('opens the returned BookRecord for EPUB and TXT', async () => {
  await store.getState().open(book.id);
  expect(store.getState().opened).toEqual(book);
  store.getState().close();
  expect(store.getState().opened).toBeNull();
  store.setState({ books: [{ ...book, format: 'txt' }] });
  ipc.invoke.mockResolvedValueOnce({
    book: { ...book, format: 'txt' },
    locator: null,
    txtPrefs: null,
  });
  await store.getState().open(book.id);
  expect(store.getState().opened?.format).toBe('txt');
});
it('does not overwrite an import item with an older in-flight list snapshot', async () => {
  let release!: (books: BookRecord[]) => void;
  ipc.invoke.mockImplementationOnce(
    () =>
      new Promise<BookRecord[]>((resolve) => {
        release = resolve;
      }),
  );
  const refresh = store.getState().refresh();
  ipc.item!(item('race'));
  books = [book];
  release([]);
  await refresh;
  expect(store.getState().books).toEqual([book]);
});
it('says only what happened in an import, and names a single book', () => {
  const none: ImportReport = { added: 0, known: 0, restored: 0, unsupported: [], failed: [] };
  expect(importSummary({ ...none, added: 1 }, 'Emma')).toBe('Added “Emma”');
  expect(importSummary({ ...none, added: 2, known: 1 })).toBe(
    'Added 2 books · 1 book already in your library',
  );
  expect(importSummary({ ...none, known: 1 }, 'Emma')).toBe('“Emma” is already in your library');
  expect(importSummary({ ...none, restored: 1 }, 'Emma')).toBe('Restored “Emma”');
  expect(importSummary({ ...none, unsupported: ['x.pdf'] })).toBe('1 file not added');
});

const other = { ...book, id: 'f'.repeat(32), title: 'Other' };
const failure = {
  path: 'C:\\a.epub',
  fileName: 'a.epub',
  error: { code: 'EPUB_INVALID', message: '' },
} as const;

it('is loading until the first list, and an error stays an error until a retry works', async () => {
  expect(store.getState().status).toBe('loading');
  ipc.invoke.mockRejectedValueOnce({ code: 'DB_ERROR', message: 'x' });
  await store.getState().refresh();
  expect(store.getState()).toMatchObject({ status: 'error', loadError: { code: 'DB_ERROR' } });
  await store.getState().refresh();
  expect(store.getState().status).toBe('ready');
  // Later failures keep the books and are reported by the caller.
  ipc.invoke.mockRejectedValueOnce({ code: 'DB_ERROR', message: 'x' });
  await expect(store.getState().refresh()).rejects.toMatchObject({ code: 'DB_ERROR' });
  expect(store.getState().status).toBe('ready');
});

it('keeps every file that was not added, with its reason, instead of a toast', async () => {
  ipc.done!({ ...done('a'), added: 0, unsupported: ['photo.pdf'], failed: [failure] });
  ipc.done!({ ...done('b'), added: 0, failed: [failure] });
  expect(store.getState().importReport).toMatchObject({
    unsupported: ['photo.pdf'],
    failed: [failure, failure],
  });
  expect(ipc.toast).not.toHaveBeenCalled();
  // While reading it waits behind a toast that stays.
  store.setState({ importReport: null });
  await store.getState().open(book.id);
  ipc.done!({ ...done('c'), added: 0, failed: [failure] });
  expect(store.getState().importReport).toBeNull();
  const options = ipc.toast.mock.calls.at(-1)![1];
  expect(options.duration).toBe(Infinity);
  options.action.onClick();
  expect(store.getState().importReport?.failed).toEqual([failure]);
});

it('selects and reveals what an import brought, unless the user selected something meanwhile', () => {
  ipc.item!(item('a'));
  ipc.done!(done('a'));
  expect(store.getState().selection).toEqual([book.id]);
  expect(store.getState().reveal).toEqual({ ids: [book.id] });
  ipc.item!({ ...item('b'), book: other });
  store.getState().setSelection([]);
  ipc.done!(done('b'));
  expect(store.getState().selection).toEqual([]);
});

it('offers the way to an imported book only when a search or a filter hides it', () => {
  store.setState({ filter: 'unread' });
  ipc.item!({ ...item('a'), book: { ...book, lastOpenedAt: null, finishedAt: null, progress: 0 } });
  ipc.done!(done('a'));
  expect(ipc.toast).toHaveBeenLastCalledWith(`Added “${book.title}”`, undefined);
  store.setState({ filter: 'finished', query: 'zzz' });
  ipc.item!(item('b'));
  ipc.done!(done('b'));
  ipc.toast.mock.calls.at(-1)![1].action.onClick();
  expect(store.getState()).toMatchObject({
    filter: 'all',
    query: '',
    selection: [book.id],
    reveal: { ids: [book.id] },
  });
});

it('redraws a large import a few times a second, not once per file', () => {
  let changes = 0;
  const unsubscribe = store.subscribe(() => changes++);
  for (let i = 0; i < 500; i++)
    ipc.item!({ ...item('big'), index: i, total: 500, book: { ...book, id: `b${i}` } });
  expect(changes).toBeLessThan(5);
  vi.advanceTimersByTime(250);
  expect(store.getState().books).toHaveLength(500);
  expect(store.getState().importing).toEqual({ done: 500, total: 500 });
  unsubscribe();
});

it('reads the list again when the library changed by itself, and keeps the place in it', async () => {
  books = [book];
  await store.getState().refresh();
  store.setState({ selection: [book.id], query: 'a', formatFilter: 'txt', scrollTop: 640 });
  const { filter, reveal } = store.getState();
  books = [{ ...book, coverPath: 'C:\\cover.jpg' }];
  ipc.changed!(null);
  await vi.advanceTimersByTimeAsync(0);
  expect(store.getState().books).toEqual(books);
  expect(store.getState()).toMatchObject({
    status: 'ready',
    selection: [book.id],
    query: 'a',
    filter,
    formatFilter: 'txt',
    scrollTop: 640,
    reveal,
  });
});

it('tells a restored file from a duplicate', () => {
  store.setState({ books: [{ ...book, fileMissing: true }] });
  ipc.item!({ ...item('r'), outcome: 'duplicate' });
  ipc.done!({ ...done('r'), added: 0, duplicates: 1 });
  expect(ipc.toast).toHaveBeenCalledWith(`Restored “${book.title}”`, undefined);
});

it('opens the one file Folio was started with, and only imports several', async () => {
  const opened = vi.fn();
  ipc.invoke.mockResolvedValueOnce(['C:\\a.epub']);
  await store.getState().takeOpenFiles(opened);
  const jobId = () =>
    ipc.invoke.mock.calls.filter(([n]) => n === 'library_import').at(-1)![1].jobId;
  ipc.item!({ ...item(jobId()), outcome: 'duplicate' });
  expect(opened).toHaveBeenCalledExactlyOnceWith(book);
  ipc.invoke.mockResolvedValueOnce(['C:\\a.epub', 'C:\\b.epub']);
  await store.getState().takeOpenFiles(opened);
  ipc.item!(item(jobId()));
  expect(opened).toHaveBeenCalledTimes(1);
  ipc.invoke.mockResolvedValueOnce([]);
  await store.getState().takeOpenFiles(opened);
  expect(ipc.invoke.mock.calls.filter(([n]) => n === 'library_import')).toHaveLength(2);
});

it('keeps the book that did not open with the reason, and reads the list again', async () => {
  store.setState({ books: [book], status: 'ready' });
  books = [{ ...book, fileMissing: true }];
  ipc.invoke.mockRejectedValueOnce({ code: 'BOOK_FILE_MISSING', message: 'x' });
  expect(await store.getState().open(book.id)).toBe(false);
  expect(store.getState().openProblem).toMatchObject({
    book,
    error: { code: 'BOOK_FILE_MISSING' },
  });
  await vi.waitFor(() => expect(store.getState().books[0]!.fileMissing).toBe(true));
  expect(store.getState().opened).toBeNull();
});

it('marks books as finished one by one with the record the backend returns', async () => {
  store.setState({ books: [book, other] });
  ipc.invoke.mockImplementation(async (_n: string, a: { bookId: string; finished: boolean }) => ({
    ...(a.bookId === book.id ? book : other),
    finishedAt: a.finished ? 5 : null,
  }));
  await store.getState().setFinished([book.id, other.id], true);
  expect(store.getState().books.map((b) => b.finishedAt)).toEqual([5, 5]);
});

it('says so, with Undo, when a finished book leaves the filter that is on; not when it stays', async () => {
  const start = { ...book, finishedAt: null, progress: 0.1 };
  store.setState({ books: [start], filter: 'all' });
  ipc.invoke.mockImplementation(async (_n: string, a: { finished: boolean }) => ({
    ...start,
    finishedAt: a.finished ? 5 : null,
  }));
  await store.getState().setFinished([book.id], true);
  expect(ipc.toast).not.toHaveBeenCalled();
  store.setState({ books: [start], filter: 'reading' });
  await store.getState().setFinished([book.id], true);
  expect(ipc.toast).toHaveBeenCalledExactlyOnceWith('Marked as finished', expect.anything());
  ipc.toast.mock.lastCall![1].action.onClick();
  await vi.waitFor(() => expect(store.getState().selection).toEqual([book.id]));
  expect(store.getState().books[0]!.finishedAt).toBeNull();
  expect(ipc.toast).toHaveBeenCalledOnce();
});

it('gives each book back the day it was finished when "not finished" is undone', async () => {
  const start = [{ ...book, finishedAt: 111 }, { ...other, finishedAt: 222 }];
  store.setState({ books: start, filter: 'finished' });
  type Args = { bookId: string; finished: boolean; finishedAt?: number };
  ipc.invoke.mockImplementation(async (_n: string, a: Args) => ({
    ...start.find((b) => b.id === a.bookId)!,
    finishedAt: a.finished ? (a.finishedAt ?? 999) : null,
  }));
  await store.getState().setFinished([book.id, other.id], false);
  expect(store.getState().books.map((b) => b.finishedAt)).toEqual([null, null]);
  ipc.toast.mock.lastCall![1].action.onClick();
  await vi.waitFor(() => expect(store.getState().selection).toHaveLength(2));
  const dates = Object.fromEntries(store.getState().books.map((b) => [b.id, b.finishedAt]));
  expect(dates).toEqual({ [book.id]: 111, [other.id]: 222 });
  expect(ipc.toast).toHaveBeenCalledOnce();
});

it('names the books whose files could not be deleted', async () => {
  store.setState({ books: [book, other] });
  ipc.invoke.mockResolvedValueOnce({
    removedIds: [book.id, other.id],
    fileErrors: [{ bookId: other.id, message: 'x' }],
    keptFiles: [],
  });
  await store.getState().remove([book.id, other.id]);
  expect(ipc.error.mock.calls[0]![0]).toContain('“Other”');
  expect(ipc.error.mock.calls[0]![0]).not.toContain(book.title);
});

it('says where a file is that was not deleted', async () => {
  store.setState({ books: [book, other] });
  const kept = [book, other].map((b) => ({ bookId: b.id, path: `D:\\Books\\${b.id}.epub` }));
  for (const keptFiles of [kept.slice(0, 1), kept]) {
    const removedIds = keptFiles.map((k) => k.bookId);
    ipc.invoke.mockResolvedValueOnce({ removedIds, fileErrors: [], keptFiles });
    await store.getState().remove(removedIds);
    const message = ipc.toast.mock.calls.at(-1)![0];
    expect(message).toContain('not deleted');
    expect(message).toContain(kept[0]!.path);
  }
  expect(ipc.toast.mock.calls.at(-1)![0]).toContain('2 files');
  expect(ipc.error).not.toHaveBeenCalled();
});

it('a new sort drops the Format or Time left order', () => {
  store.getState().setColumnSort({ key: 'format', dir: 'asc' });
  store.getState().setSort('title', 'asc');
  expect(store.getState().columnSort).toBeNull();
});

/** Answers app_info with what `offline` says at the time. */
const withFolder = (state: { offline: boolean }) => {
  const others = ipc.invoke.getMockImplementation()!;
  ipc.invoke.mockImplementation(async (name: string, args: never) =>
    name === 'app_info' ? { libraryOffline: state.offline } : others(name, args),
  );
};

it('a book that does not open waits for the state of the library folder before it says why', async () => {
  const folder = { offline: false };
  withFolder(folder);
  await store.getState().loadInfo();
  store.setState({ books: [book], status: 'ready' });
  folder.offline = true; // unplugged while Folio runs
  const seen: unknown[] = [];
  const stopWatching = store.subscribe(({ openProblem }) => openProblem && seen.push(openProblem));
  ipc.invoke.mockRejectedValueOnce({ code: 'BOOK_FILE_MISSING', message: 'x' });
  await store.getState().open(book.id);
  stopWatching();
  expect(seen.length).toBeGreaterThan(0);
  for (const problem of seen) expect(problem).toMatchObject({ libraryOffline: true });
});

it('asks for the state of the folder with every list, and lists again once it is back', async () => {
  const folder = { offline: true };
  withFolder(folder);
  await store.getState().refresh();
  await vi.waitFor(() => expect(store.getState().info?.libraryOffline).toBe(true));
  folder.offline = false;
  ipc.invoke.mockClear();
  ipc.changed!(null);
  await vi.waitFor(() => expect(store.getState().info?.libraryOffline).toBe(false));
  const lists = () => ipc.invoke.mock.calls.filter(([n]) => n === 'library_list').length;
  await vi.waitFor(() => expect(lists()).toBe(2)); // the first may have been read too early
  await vi.advanceTimersByTimeAsync(100);
  expect(lists()).toBe(2);
});

it('a sort chosen in Settings drops the Format or Time left order, another setting does not', () => {
  store.getState().setColumnSort({ key: 'timeLeft', dir: 'asc' });
  settings.getState().patch({ library: { filter: 'reading' } });
  expect(store.getState().columnSort).not.toBeNull();
  settings.getState().patch({ library: { sort: 'title', sortDir: 'asc' } });
  expect(store.getState()).toMatchObject({ sort: 'title', sortDir: 'asc', columnSort: null });
});

it('knows which book is being opened until it is open, has failed or was left', async () => {
  store.setState({ books: [book], status: 'ready' });
  let answer!: { resolve(v: unknown): void; reject(e: unknown): void };
  const slow = () =>
    ipc.invoke.mockImplementationOnce(
      () => new Promise((resolve, reject) => (answer = { resolve, reject })),
    );
  slow();
  let opened = store.getState().open(book.id);
  expect(store.getState().opening).toEqual({ bookId: book.id, noteId: null });
  answer.resolve(example.result);
  await opened;
  expect(store.getState().opening).toBeNull();
  slow();
  opened = store.getState().open(book.id);
  answer.reject({ code: 'EPUB_INVALID', message: 'x' });
  await opened;
  expect(store.getState().opening).toBeNull();
  slow();
  opened = store.getState().open(book.id);
  store.getState().close();
  expect(store.getState().opening).toBeNull();
  answer.resolve(example.result);
  expect(await opened).toBe(false);
});

it('says how a move of the books ended, with the books that stayed behind', () => {
  const rows = ['A', 'B', 'C', 'D', 'E'].map((title) => ({ ...book, id: title, title }));
  const failed = (...ids: string[]) => ids.map((bookId) => ({ bookId, message: 'locked' }));
  const one = moveSummary({ moved: 1, failed: failed('B') }, rows);
  expect(one).toContain('1 book was moved');
  expect(one).toContain('1 book could not be moved and is still in the old folder: “B”.');
  const many = moveSummary({ moved: 0, failed: failed('A', 'B', 'C', 'D') }, rows);
  expect(many).not.toContain('0 books');
  expect(many).toContain('4 books could not be moved and are still in the old folder: “A”, “B” and 2 more books.');
  expect(many).toContain('try again');
  expect(many).not.toContain('locked');
  expect(many).not.toContain('went wrong');
  // A book that is not listed any more has no name.
  expect(moveSummary({ moved: 2, failed: failed('gone') }, rows)).toContain(
    'still in the old folder.',
  );
});

it('opens a book once however often it is asked for, and at the highlight it was asked for', async () => {
  store.setState({ books: [book], status: 'ready' });
  const answers: ((v: unknown) => void)[] = [];
  const slow = () =>
    ipc.invoke.mockImplementationOnce(() => new Promise((resolve) => answers.push(resolve)));
  slow();
  const first = store.getState().open(book.id, '7');
  const second = store.getState().open(book.id, '7'); // a double click
  expect(ipc.invoke.mock.calls.filter(([n]) => n === 'book_open')).toHaveLength(1);
  answers[0]!(example.result);
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect(takeNoteVisit(book.id)).toBe('7');
  store.getState().close();
  // Another highlight of the same book is another place: the last one asked for counts.
  slow();
  slow();
  const seventh = store.getState().open(book.id, '7');
  const eighth = store.getState().open(book.id, '8');
  answers[1]!(example.result);
  answers[2]!(example.result);
  expect([await seventh, await eighth]).toEqual([false, true]);
  expect(takeNoteVisit(book.id)).toBe('8');
});

it('a book that is not wanted any more stays closed, and leaves no highlight to go to', async () => {
  store.setState({ books: [book], status: 'ready' });
  expect(store.getState().cancelOpen()).toBe(false);
  let answer!: (v: unknown) => void;
  ipc.invoke.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  const opened = store.getState().open(book.id, '7');
  expect(store.getState().cancelOpen()).toBe(true);
  answer(example.result);
  expect(await opened).toBe(false);
  expect(store.getState()).toMatchObject({ opened: null, opening: null });
  expect(takeNoteVisit(book.id)).toBeNull();
});

it('Show brings the library to the front first, and the message stays while that has to wait', async () => {
  let free = false;
  (await store.getState().connect(() => free))();
  store.setState({ filter: 'finished' });
  ipc.item!(item('j'));
  ipc.done!(done('j'));
  const { action } = ipc.toast.mock.calls.at(-1)![1];
  const click = { preventDefault: vi.fn() };
  action.onClick(click);
  expect(click.preventDefault).toHaveBeenCalledOnce();
  expect(store.getState().filter).toBe('finished');
  free = true;
  action.onClick(click);
  expect(store.getState()).toMatchObject({ filter: 'all', selection: [book.id] });
  expect(store.getState().reveal).toEqual({ ids: [book.id], asked: true });
});

it('the book that was read is looked for in the list when it closes', async () => {
  await store.getState().open(book.id);
  store.getState().close();
  expect(store.getState().reveal).toEqual({ ids: [book.id] });
});
