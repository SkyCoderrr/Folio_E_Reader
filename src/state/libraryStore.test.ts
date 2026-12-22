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
import { importSummary, type ImportReport } from './importSummary';
import { mergePatch } from './appearance';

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
vi.mock('../ipc/commands', () => ({ invoke: ipc.invoke }));
vi.mock('../ipc/events', () => ({
  listen: async (name: string, cb: never) => {
    if (name === 'import://item') ipc.item = cb;
    if (name === 'import://done') ipc.done = cb;
    if (name === 'library://changed') ipc.changed = cb;
    return ipc.stop;
  },
}));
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
      if (name === 'library_remove') return { removedIds: args.bookIds, fileErrors: [] };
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

it('names the books whose files could not be deleted', async () => {
  store.setState({ books: [book, other] });
  ipc.invoke.mockResolvedValueOnce({
    removedIds: [book.id, other.id],
    fileErrors: [{ bookId: other.id, message: 'x' }],
  });
  await store.getState().remove([book.id, other.id]);
  expect(ipc.error.mock.calls[0]![0]).toContain('“Other”');
  expect(ipc.error.mock.calls[0]![0]).not.toContain(book.title);
});

it('a new sort drops the Format or Time left order', () => {
  store.getState().setColumnSort({ key: 'format', dir: 'asc' });
  store.getState().setSort('title', 'asc');
  expect(store.getState().columnSort).toBeNull();
});
