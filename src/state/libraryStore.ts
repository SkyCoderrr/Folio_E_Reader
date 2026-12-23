import { errorCopy } from '../ipc/errorCopy';
import { create } from 'zustand';
import type {
  AppInfo,
  BookRecord,
  BookOpenResult,
  LibrarySettings,
  LibrarySort,
} from '@contract/types';
import { toast } from 'sonner';
import { invoke, isAppError } from '../ipc/commands';
import { listen } from '../ipc/events';
import { useSettings } from './settingsStore';
import { bookNames, importSummary, mergeReports, type ImportReport } from './importSummary';
import { undoToast } from '../ui/undoToast';
import {
  bookNoun,
  filterBooks,
  isFinished,
  searchBooks,
  type ColumnSort,
  type FormatFilter,
} from '../features/library/libraryModel';

type Preferences = Pick<LibrarySettings, 'view' | 'sort' | 'sortDir' | 'filter'>;
export interface LibraryState extends Preferences {
  books: BookRecord[];
  /** Whether `books` is the library yet: an empty list means nothing before 'ready'. */
  status: 'loading' | 'ready' | 'error';
  loadError: unknown;
  opened: BookRecord | null;
  openedData: BookOpenResult | null;
  /** The highlight it was opened for. */
  openedAt: string | null;
  /** The book `open` is waiting for, and the highlight it is opened at. */
  opening: Opening | null;
  /** A book that did not open, at which highlight, and why; `libraryOffline` as it was at that moment. */
  openProblem: { book: BookRecord; noteId: string | null; error: unknown; libraryOffline: boolean } | null;
  /** `libraryOffline` changes while Folio runs (a drive comes and goes): read with every list. */
  info: AppInfo | null;
  importing: { done: number; total: number } | null;
  /** Files that could not be added, until the user has seen them. */
  importReport: ImportReport | null;
  selection: string[];
  /** Books an import brought, or the one just read, until the library has scrolled to them. */
  reveal: Reveal | null;
  query: string;
  formatFilter: FormatFilter;
  /** Session-only order, over the persisted `sort`. */
  columnSort: ColumnSort | null;
  /** Where the list was when the library was left. */
  scrollTop: number;
  /** `toLibrary`: brings the library to the front; false when another screen has to be answered first. */
  connect(toLibrary?: () => boolean): Promise<() => void>;
  refresh(): Promise<void>;
  loadInfo(): Promise<AppInfo>;
  /**
   * `onBook`: called with the first book of the job, new or known, as soon as it is in the library. It
   * shows the book itself, or answers false: then a message tells of it, as of any other import.
   */
  importPaths(paths: string[], onBook?: (book: BookRecord) => boolean): Promise<void>;
  pickAndImport(): Promise<void>;
  /** Imports the files Folio was asked to open from Explorer; a single one goes to `onBook`. */
  takeOpenFiles(onBook: (book: BookRecord) => boolean): Promise<void>;
  remove(ids: string[]): Promise<void>;
  setFinished(ids: string[], finished: boolean): Promise<void>;
  /**
   * One at a time: asked for again while it is opened, it is the same opening. false when the book
   * did not open (see openProblem), or when it was not wanted any more (cancelOpen, another book).
   */
  open(bookId: string, noteId?: string | null): Promise<boolean>;
  /** The book that is being opened stays closed; false when there is none. */
  cancelOpen(): boolean;
  close(): void;
  setView(view: Preferences['view']): void;
  setSort(sort: LibrarySort, sortDir: Preferences['sortDir']): void;
  setColumnSort(columnSort: ColumnSort): void;
  setFilter(filter: Preferences['filter']): void;
  setFormatFilter(formatFilter: FormatFilter): void;
  setQuery(query: string): void;
  setSelection(selection: string[]): void;
}

export interface Reveal {
  ids: string[];
  /** The reader asked to see them: they get the keyboard, wherever it is. */
  asked?: boolean;
}
export interface Opening {
  bookId: string;
  noteId: string | null;
}

interface Job {
  done: number;
  total: number;
  added: BookRecord[];
  known: BookRecord[];
  restored: BookRecord[];
  onBook?: (book: BookRecord) => boolean;
  /** The selection when the job began: an import moves it only if the user has not. */
  selection: string[];
}

/** An import can report thousands of files; the list redraws at most this often. */
const FLUSH_MS = 200;
/** The message that offers the way to books a filter hides. */
const SHOW_TOAST = 'library-show';

export function createLibraryStore(settings = useSettings) {
  let revision = 0;
  let request = 0;
  let infoRequest = 0;
  /** What the opening in `opening` comes to. */
  let outcome = Promise.resolve(false);
  let toLibrary = () => true;
  const jobs = new Map<string, Job>();
  let arrived: BookRecord[] = [];
  let stale = false; // progress or books changed since the last flush
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  return create<LibraryState>((set, get) => {
    const withBooks = (changed: BookRecord[]) => {
      const ids = new Set(changed.map((b) => b.id));
      return [...changed, ...get().books.filter((b) => !ids.has(b.id))];
    };
    const upsert = (book: BookRecord) => {
      revision++;
      set({ books: withBooks([book]) });
    };
    /** Shows the books and the progress that arrived since the last flush. */
    const flush = () => {
      const values = [...jobs.values()];
      const books = arrived;
      arrived = [];
      stale = false;
      set({
        ...(books.length ? { books: withBooks(books) } : {}),
        importing: values.length
          ? {
              done: values.reduce((n, j) => n + j.done, 0),
              total: values.reduce((n, j) => n + j.total, 0),
            }
          : null,
      });
    };
    const flushNow = () => {
      if (flushTimer !== null) clearTimeout(flushTimer);
      flushTimer = null;
      flush();
    };
    /** The first change shows at once, the ones that follow it together. */
    const flushSoon = () => {
      stale = true;
      if (flushTimer !== null) return;
      flush();
      const again = () => {
        flushTimer = null;
        if (!stale) return;
        flush();
        flushTimer = setTimeout(again, FLUSH_MS);
      };
      flushTimer = setTimeout(again, FLUSH_MS);
    };
    const job = (id: string, total: number): Job => {
      const known = jobs.get(id);
      if (known) return known;
      const added = {
        done: 0,
        total,
        added: [],
        known: [],
        restored: [],
        selection: get().selection,
      };
      jobs.set(id, added);
      return added;
    };
    const finish = (report: ImportReport, j: Job) => {
      const arrivals = j.added.length ? j.added : [...j.restored, ...j.known];
      const single = arrivals.length === 1 ? arrivals[0]!.title : undefined;
      const problems = report.failed.length + report.unsupported.length > 0;
      const reading = get().opened !== null || get().opening !== null;
      const ids = arrivals.map((b) => b.id);
      if (!reading && ids.length && get().selection === j.selection)
        set({ selection: ids, reveal: { ids } });
      if (problems) {
        if (!reading) set({ importReport: mergeReports(get().importReport, report) });
        else
          toast(importSummary(report, single), {
            duration: Infinity,
            closeButton: true,
            action: {
              label: 'Details',
              onClick: () => set({ importReport: mergeReports(get().importReport, report) }),
            },
          });
      } else if (!j.onBook) {
        // A search or a filter can hide what was just added: offer the way to it.
        const { query, filter, formatFilter } = get();
        const visible = searchBooks(filterBooks(arrivals, filter, formatFilter), query);
        const hidden = !reading && visible.length < arrivals.length;
        toast(
          importSummary(report, single),
          hidden
            ? {
                id: SHOW_TOAST,
                action: {
                  label: 'Show',
                  onClick: (e) => {
                    if (!toLibrary()) return e.preventDefault(); // the message stays
                    preferences({ filter: 'all' });
                    set({ query: '', formatFilter: 'all', selection: ids, reveal: { ids, asked: true } });
                  },
                },
              }
            : undefined,
        );
      }
    };
    const preferences = (partial: Partial<Preferences>) => {
      settings.getState().setLibrary(partial);
      set(partial);
    };
    /** `opening` in the state is this very object for as long as the reader waits for it. */
    const load = async (opening: Opening): Promise<boolean> => {
      const { bookId, noteId } = opening;
      const book = get().books.find((b) => b.id === bookId);
      const wanted = () => get().opening === opening;
      try {
        const result = await invoke('book_open', { bookId });
        if (!wanted()) return false;
        upsert(result.book);
        toast.dismiss(SHOW_TOAST); // it would lead out of the book
        set({
          opened: result.book,
          openedData: result,
          openedAt: noteId,
          opening: null,
          openProblem: null,
          selection: [bookId],
        });
        return true;
      } catch (error) {
        // A missing file is lost, or its drive is not connected just now: never offer to remove a
        // book before that is known.
        const info =
          wanted() && isAppError(error) && error.code === 'BOOK_FILE_MISSING'
            ? await get()
                .loadInfo()
                .catch(() => get().info)
            : get().info;
        if (!wanted()) return false;
        const libraryOffline = info?.libraryOffline ?? false;
        set({ opening: null, ...(book ? { openProblem: { book, noteId, error, libraryOffline } } : {}) });
        if (!book) toast.error(errorMessage(error));
        // The file may have gone since the list was read: show that on the book too.
        void get()
          .refresh()
          .catch(() => undefined);
        return false;
      }
    };
    return {
      ...settings.getState().settings.library,
      books: [],
      status: 'loading',
      loadError: null,
      opened: null,
      openedData: null,
      openedAt: null,
      opening: null,
      openProblem: null,
      info: null,
      importing: null,
      importReport: null,
      selection: [],
      reveal: null,
      query: '',
      formatFilter: 'all',
      columnSort: null,
      scrollTop: 0,
      connect: async (bringToFront) => {
        if (bringToFront) toLibrary = bringToFront;
        const sync = () => {
          const { view, sort, sortDir, filter } = settings.getState().settings.library;
          // An order chosen in Settings replaces the one of this session, as one chosen here does.
          const reordered = sort !== get().sort || sortDir !== get().sortDir;
          set({ view, sort, sortDir, filter, ...(reordered ? { columnSort: null } : {}) });
        };
        const stops = [settings.subscribe(sync)];
        sync();
        try {
          stops.push(
            await listen('import://item', (item) => {
              const j = job(item.jobId, item.total);
              Object.assign(j, { done: item.index + 1, total: item.total });
              const { book } = item;
              if (book) {
                const before = get().books.find((b) => b.id === book.id);
                if (item.outcome === 'added') j.added.push(book);
                else if (before?.fileMissing && !book.fileMissing) j.restored.push(book);
                else j.known.push(book);
                revision++;
                arrived.push(book);
              }
              flushSoon();
              if (book && j.added.length + j.known.length + j.restored.length === 1 && !j.onBook?.(book))
                j.onBook = undefined;
            }),
          );
          stops.push(
            await listen('import://done', (result) => {
              const j = job(result.jobId, result.total);
              jobs.delete(result.jobId);
              flushNow();
              toast.dismiss(result.jobId);
              finish(
                {
                  added: result.added,
                  known: result.duplicates - j.restored.length,
                  restored: j.restored.length,
                  unsupported: result.unsupported,
                  failed: result.failed,
                },
                j,
              );
              void get()
                .refresh()
                .catch((e: unknown) => toast.error(errorMessage(e)));
            }),
          );
          // Rust changed listed books by itself; the list is all there is to redo.
          stops.push(
            await listen('library://changed', () => {
              void get()
                .refresh()
                .catch((e: unknown) => toast.error(errorMessage(e)));
            }),
          );
          return () => stops.forEach((stop) => stop());
        } catch (e) {
          stops.forEach((stop) => stop());
          throw e;
        }
      },
      refresh: async () => {
        const current = ++request;
        const before = revision;
        if (get().status === 'error') set({ status: 'loading' });
        let books: BookRecord[];
        try {
          const list = invoke('library_list', {});
          void get()
            .loadInfo()
            .catch((e: unknown) => console.warn('app_info failed', e));
          books = await list;
        } catch (e) {
          if (current !== request) return;
          if (get().status === 'ready') throw e;
          // Nothing to show yet: the library says so itself, with a way to try again.
          set({ status: 'error', loadError: e });
          return;
        }
        if (current !== request) return;
        // An import/removal may finish while the list snapshot is in flight.
        if (before !== revision) return get().refresh();
        const { selection } = get();
        const ids = new Set(books.map((b) => b.id));
        set({
          books,
          status: 'ready',
          loadError: null,
          selection: selection.every((id) => ids.has(id))
            ? selection
            : selection.filter((id) => ids.has(id)),
        });
      },
      loadInfo: async () => {
        const current = ++infoRequest;
        const info = await invoke('app_info', {});
        if (current !== infoRequest) return info;
        const back = get().info?.libraryOffline && !info.libraryOffline;
        set({ info });
        // The list may have been read just before the folder came back.
        if (back)
          void get()
            .refresh()
            .catch((e: unknown) => toast.error(errorMessage(e)));
        return info;
      },
      importPaths: async (paths, onBook) => {
        if (!paths.length) return;
        const jobId = crypto.randomUUID();
        jobs.set(jobId, {
          done: 0,
          total: paths.length,
          added: [],
          known: [],
          restored: [],
          onBook,
          selection: get().selection,
        });
        flushNow();
        // The library shows the progress itself; the reader has no place for it.
        if (get().opened) toast.loading('Adding to your library…', { id: jobId });
        try {
          await invoke('library_import', { jobId, paths });
          // Completion events, which can precede this response, own the progress state.
        } catch (e) {
          jobs.delete(jobId);
          flushNow();
          toast.dismiss(jobId);
          throw e;
        }
      },
      pickAndImport: async () => get().importPaths(await invoke('dialog_pick_books', {})),
      takeOpenFiles: async (onBook) => {
        const paths = await invoke('app_take_open_files', {});
        await get().importPaths(paths, paths.length === 1 ? onBook : undefined);
      },
      remove: async (ids) => {
        if (!ids.length) return;
        const before = get().books;
        const result = await invoke('library_remove', { bookIds: ids });
        revision++;
        const removed = new Set(result.removedIds);
        arrived = arrived.filter((b) => !removed.has(b.id));
        set({
          books: get().books.filter((b) => !removed.has(b.id)),
          selection: get().selection.filter((id) => !removed.has(id)),
        });
        const kept = new Set(result.fileErrors.map((f) => f.bookId));
        if (kept.size)
          toast.error(
            `Removed from the library, but the file could not be deleted from the library folder: ${bookNames(before.filter((b) => kept.has(b.id)))}.`,
            { duration: 10_000 },
          );
        // Folio deletes only what it is sure to have made itself.
        const left = result.keptFiles;
        if (left.length)
          toast(
            left.length === 1
              ? `Removed from the library. The file was not deleted, because it may be your only copy: ${left[0].path}`
              : `Removed from the library. ${left.length.toLocaleString()} files were not deleted, because they may be your only copies. The first is ${left[0].path}`,
            { duration: 15_000 },
          );
      },
      setFinished: async (ids, finished) => {
        const changed = get().books.filter((b) => ids.includes(b.id) && isFinished(b) !== finished);
        for (const { id } of changed)
          upsert(await invoke('book_set_finished', { bookId: id, finished }));
        const { filter, formatFilter, books } = get();
        const now = changed.flatMap(({ id }) => books.find((b) => b.id === id) ?? []);
        if (filterBooks(now, filter, formatFilter).length === now.length) return;
        // It is gone from the list that was asked for, as if it had been removed.
        const back = now.map((b) => b.id);
        const as = finished ? 'as finished' : 'as not finished';
        const text = back.length > 1 ? `${bookNoun(now)} marked ${as}` : `Marked ${as}`;
        undoToast(`finished ${back}`, text, {
          undo: async () => {
            try {
              // Finished again means on the day it was, not today.
              for (const { id, finishedAt } of changed)
                if (get().books.some((b) => b.id === id))
                  upsert(await invoke('book_set_finished', { bookId: id, finished: !finished, finishedAt: finishedAt ?? undefined }));
              set({ selection: back, reveal: { ids: back } });
            } catch (e) {
              toast.error(errorMessage(e));
            }
          },
        });
      },
      open: (bookId, noteId = null) => {
        const now = get().opening;
        if (now?.bookId === bookId && now.noteId === noteId) return outcome;
        const opening: Opening = { bookId, noteId };
        set({ opening });
        outcome = load(opening);
        return outcome;
      },
      cancelOpen: () => {
        if (!get().opening) return false;
        set({ opening: null });
        return true;
      },
      close: () => {
        const { opened, reveal } = get();
        set({
          opened: null,
          openedData: null,
          openedAt: null,
          opening: null,
          // Reading it may have moved it in the list.
          reveal: opened ? { ids: [opened.id] } : reveal,
        });
      },
      setView: (view) => preferences({ view }),
      setSort: (sort, sortDir) => {
        preferences({ sort, sortDir });
        set({ columnSort: null });
      },
      setColumnSort: (columnSort) => set({ columnSort }),
      setFilter: (filter) => preferences({ filter }),
      setFormatFilter: (formatFilter) => set({ formatFilter }),
      setQuery: (query) => set({ query }),
      setSelection: (selection) => set({ selection }),
    };
  });
}

/** #10: what the UI shows for a failure is the user copy for its ErrorCode, never its message. */
export const errorMessage = errorCopy;
export const useLibrary = createLibraryStore();
