/**
 * ReaderSession (#2): everything that happens while one book is open, without React. It owns
 * opening the book, the renderer and its remounts (layout swap, TXT re-split; one transition queue,
 * N6/N9), the reading position and its one progress (N2: the renderer's locator, char basis via the
 * locator bridge, 1 at the end, N1), position saving, reading stats, bookmarks, chapter visit
 * memory, the reader's keys and the reader panels. ReaderView subscribes to its state and draws it.
 *
 * Rules that need no session live beside it: jumpHistory (the way back), places (naming and finding
 * a place), readerSearch (search in the book), bookmarksInView, chapterBounds (Home and End),
 * arrivalCue (the tick beside the line of a jump), timeLeft, screens (how much a screen holds),
 * endOfBook, openFailure, settle, frameWatch, newPages (a TXT place on pages made anew).
 */
import { convertFileSrc } from '@tauri-apps/api/core';
import type { ActionId, Bookmark, BookOpenResult, BookRecord, EpubSectionChars, ErrorCode, Locator, Settings, TxtManifest, TxtPrefsPatch } from '@contract/types';
import { toast } from 'sonner';
import { noteMarks } from '../../../engine/annotations/colors';
import { epubSource } from '../../../engine/book/epubSource';
import { txtSource, createTxtLocatorBridge } from '../../../engine/book/txtSource';
import type { BookSource, TocItem } from '../../../engine/book/BookSource';
import { createLocatorBridge, PositionPersistence } from '../../../engine/locator';
import { chooseRenderer, createRenderer, type ScrollRenderer } from '../../../engine/renderers/createRenderer';
import type { GoToTarget, LoadEvent, RelocateReason } from '../../../engine/renderers/Renderer';
import { isBookEnd, withoutFalseEnd } from '../../../engine/renderers/flow/flowAnchor';
import { sectionWeights } from '../../../engine/renderers/flow/flowMath';
import { measureEpubSections } from '../../../engine/book/epubMeasurements';
import { searchMarks, type SearchHit, type TextPoint } from '../../../engine/search';
import { compileStyle } from '../../../engine/style/compileStyle';
import { installKeyRouter, isActivationKey, keyOwner } from '../../../engine/input/keyRouter';
import { effectiveKeymap, type Scope } from '../../../engine/input/keymap';
import { AutoScroller, type AutoScrollState } from '../../../engine/input/autoScroller';
import { SmoothScroller, type HoldUnit } from '../../../engine/input/smoothScroller';
import { pauseReading, subscribeReadingPause } from '../../../engine/input/pauseBus';
import { SessionTracker } from '../../../engine/sessionTracker';
import { sortBookmarks } from '../../../engine/bookmarks';
import { invoke, isAppError } from '../../../ipc/commands';
import { listen } from '../../../ipc/events';
import { errorCopy } from '../../../ipc/errorCopy';
import { useSettings, loadSettings, flushSettings } from '../../../state/settingsStore';
import { notifySettingsError } from '../../../state/settingsNotice';
import { overlays } from '../../../state/overlayStore';
import { windowState } from '../../../ui/useWindowState';
import type { BookSearch } from '../../search/searchController';
import { hitInView, showHit } from '../../search/showHit';
import { prepareTxtPreferences } from '../../txt/txtSettings';
import {
  buildTocSpans,
  chapterKeyFor,
  classifyToc,
  tocLabelAt,
  tocOrdinal,
  txtChapterKey,
  type TocBookInfo,
  type TocReading,
  type TocSpan,
} from '../../toc/tocModel';
import { noteEditor } from '../../notes/noteEditor';
import { takeNoteVisit } from '../../notes/noteVisit';
import { ReferenceShelf } from '../../passages/reference';
import { TWO_PAGES_TURN } from '../../settings/layoutCopy';
import { contentsAnchors } from '../../toc/tocOffsets';
import { ChapterMemory, type ChapterReadApi } from '../../toc/chapterMemory';
import { sidebarModeFor } from '../../toc/sidebarMode';
import { sectionChapterLabels } from '../ReaderFooter.labels';
import { ArrivalCue, sameCue, type Cue } from './arrivalCue';
import { bookmarksInView, samePlace } from './bookmarksInView';
import { EndOfBook } from './endOfBook';
import { watchFrames } from './frameWatch';
import { watchPointer } from './idleCursor';
import { closedHistories, JumpHistory, type JumpHistoryView } from './jumpHistory';
import { placeOnNewPages } from './newPages';
import { openFailureCopy } from './openFailure';
import { chapterAt, locatorAt, positionAt, progressOf } from './places';
import { ReaderNotes } from './readerNotes';
import { ReaderSearch, type SearchScope } from './readerSearch';
import { isCjk, screenChars } from './screens';
import { chapterBounds } from './chapterBounds';
import { settleWithin } from './settle';
import { NO_TIME_LEFT, timeLeft, type TimeLeft } from './timeLeft';
import { TransitionQueue } from './transitionQueue';

export interface Mark {
  id: string;
  left: number;
  top: number;
}
export type SidebarTab = 'contents' | 'bookmarks' | 'notes' | 'search';

export interface ReaderState {
  title: string;
  /** The renderer's locator: the one position and progress (footer, readout, TOC, bookmarks). */
  position: Locator | null;
  /** true once the text is on screen for the first time. */
  ready: boolean;
  /** Chapter title of the position (chapterAt); null in front matter. */
  chapter: string | null;
  toc: TocItem[];
  spans: readonly TocSpan[];
  /** The one current-chapter reading (#14), passed to the TOC, the readout and the visit memory. */
  reading: TocReading;
  /** Ordinal of the current entry (footer readout); null when none. */
  ordinal: { index: number; count: number } | null;
  /** true while a cold/partial EPUB cache is measured behind the mounted text. */
  measuring: boolean;
  readKeys: ReadonlySet<string>;
  bookmarks: readonly Bookmark[];
  marks: readonly Mark[];
  /** The tick beside the line of the last jump, for a moment. */
  cue: Cue | null;
  /** A bookmark is on the page shown: the bookmark button is filled and removes it. */
  bookmarked: boolean;
  /** Chapter label per section (places.ts); empty until the book is read. */
  labels: readonly (string | null)[];
  history: JumpHistoryView;
  estimates: TimeLeft;
  effectivePages: 1 | 2;
  auto: { state: AutoScrollState; speed: number; visible: boolean };
  sizeLabel: { px: number | null; stamp: number };
  /**
   * `focus` changes when the keyboard opened it: focus then moves into the panel. `field` changes
   * when the search field is to take the cursor (0: it does not).
   */
  sidebar: { open: boolean; animate: boolean; tab: SidebarTab; focus: number; field: number };
  /** The search in this book; null until it is first opened. It lives on while the sidebar is closed. */
  search: BookSearch | null;
  appearance: { open: boolean; byKey: boolean };
  /** The Go to popover (Ctrl+G, or a click on the percentage). */
  goto: boolean;
  /** The end-of-book panel, with the time spent in this book (null: not tracked). */
  end: { readMs: number | null } | null;
  /** Open/mount failure (the only fatal panel, #10). User copy, never a backend message. */
  fatal: { message: string; code: ErrorCode | null } | null;
}

export interface ReaderSessionCallbacks {
  onBack(): void;
  /** A section of `source` is on the page: links, pictures and the context menu are wired there. */
  onSection?(event: LoadEvent, source: BookSource): void;
}

const NONE: TocReading = { currentKey: null, currentHref: null, currentChapterKey: null, percent: null };
/** Every input that counts as reading activity (#3: added and removed from one list). */
const ACTIVITY_EVENTS = ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart'] as const;
const SIDEBAR = 'reader.sidebar';
const APPEARANCE = 'reader.appearance';
/** Leaving a book waits this long for its last writes, never longer (the same bound as quitting). */
const LEAVE_MS = 1500;
const AUTO_PILL_MS = 1500;
const TICK_MS = 1000;
/** Keys that go on for as long as they are held: where to, and by what. */
const HELD: Partial<Record<ActionId, [1 | -1, HoldUnit]>> = {
  'scroll.down': [1, 'line'],
  'scroll.up': [-1, 'line'],
  'page.next': [1, 'page'],
  'page.prev': [-1, 'page'],
};

const chapterReadApi: ChapterReadApi = {
  get: async (bookId) => (await invoke('chapters_read_get', { bookId })).chapterKeys,
  mark: async (bookId, chapterKey) => (await invoke('chapter_mark_read', { bookId, chapterKey })).chapterKeys,
};

const GOTO_FIELD = 'reader-goto';
const focused = () => document.activeElement as HTMLElement | null;
const inSidebar = (el: Element | null) => !!el?.closest('[data-reader-sidebar]');
/**
 * What had the focus before a panel took it, if it is a control that is still there. After a jump
 * the text has the reader's attention, unless they are writing a note.
 */
const backTo = (from: HTMLElement | null, jumped: boolean): HTMLElement | null =>
  from?.isConnected &&
  keyOwner(from) &&
  !from.closest('[inert]') &&
  (!jumped || from.closest('[data-note-card]'))
    ? from
    : null;

const sameMarks = (a: readonly Mark[], b: readonly Mark[]) =>
  a.length === b.length && a.every((m, i) => m.id === b[i]!.id && m.left === b[i]!.left && m.top === b[i]!.top);
/** What changes when the backend moves a place of a TXT to new pages. */
const PLACE = ['sectionIndex', 'charOffset', 'globalCharOffset', 'snippet'] as const;
/** What a bookmark shows of its line. */
const bookmarkSnippet = (at: Locator) => Array.from(at.snippet).slice(0, 60).join('');
/** The sessions that are running: an Undo can outlive the one that offered it. */
const running = new Set<ReaderSession>();

const layoutOf = ({ reader }: Settings) => ({
  flow: reader.flow,
  pagesPerView: reader.pagesPerView === 2 ? (2 as const) : (1 as const),
});
const sameEstimates = (a: TimeLeft, b: TimeLeft) => a.chapter === b.chapter && a.book === b.book;

export class ReaderSession {
  readonly book: BookRecord;
  /** The passage kept beside the page. */
  readonly reference = new ReferenceShelf(() => this.openReference());
  /** Highlights and notes. */
  readonly notes: ReaderNotes;
  #cb: ReaderSessionCallbacks;
  #openedData?: BookOpenResult;
  #host: HTMLElement;
  #state: ReaderState;
  #listeners = new Set<() => void>();
  #queue = new TransitionQueue();
  #stops: (() => void)[] = [];
  #rendererStops: (() => void)[] = [];
  #disposed = false;
  #ready = false;
  #suspended = false;
  #renderer: ScrollRenderer | null = null;
  /** What the renderer was made for, and kept in step with settings that need no other one. */
  #layout: ReturnType<typeof layoutOf> = { flow: 'scroll', pagesPerView: 1 };
  #scroller: SmoothScroller | null = null;
  #auto: AutoScroller | null = null;
  #source: BookSource | null = null;
  #manifest: TxtManifest | null = null;
  /** Body text per section, the basis of the progress weights: cached/measured EPUB chars, or TXT manifest chars. */
  #sectionChars: number[] | null = null;
  #tocBook: TocBookInfo | null = null;
  #persistence: PositionPersistence | null = null;
  /** Last live locator: React detaches the iframes before cleanup, the final save must not read them. */
  #lastLocator: Locator | null = null;
  #tracker: SessionTracker;
  #memory: ChapterMemory;
  #history: JumpHistory;
  #search: ReaderSearch;
  /** The last place the renderer was sent to: whether it got there, and whether the reader moved on. */
  #trip: { arrived: boolean; left: boolean; quiet: boolean; line: Locator | null } | null = null;
  #cue = new ArrivalCue(() => this.#scheduleMarks());
  #end = new EndOfBook();
  #endAsked = false;
  /** Active reading time in this book, for the end panel. */
  #readMs = 0;
  #leaving: Promise<void> | undefined;
  #jump = false;
  /** Search or Go to, asked for before there was a text to use it on. */
  #asked: (() => void) | null = null;
  #bossHidden = false;
  #focused = true;
  #bookmarkWrites = Promise.resolve();
  /** Where Ctrl+D was pressed and the bookmark is still to be written. */
  #marking = new Set<Locator>();
  /** Bookmarks written since new pages were asked for, by ID: the backend may not have moved them. */
  #late: Map<string, Locator> | null = null;
  /** A TXT is getting new pages: places on the old ones are not saved, they mean nothing on the new. */
  #repaging = false;
  #txtRevision = 0;
  #txtApplied = 0;
  #styleDirty = false;
  #marksFrame = 0;
  #fieldStamp = 0;
  /** What had the focus when a key opened "Go to", or took it into the sidebar. */
  #gotoFrom: HTMLElement | null = null;
  #sidebarFrom: HTMLElement | null = null;
  #pillTimer: ReturnType<typeof setTimeout> | undefined;
  #pillHeld = false;
  #motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(book: BookRecord, host: HTMLElement, callbacks: ReaderSessionCallbacks, openedData?: BookOpenResult) {
    this.book = book;
    this.#openedData = openedData;
    this.#host = host;
    this.#cb = callbacks;
    const stats = useSettings.getState().settings.stats;
    this.#tracker = new SessionTracker(book.id, stats.idleTimeoutSec * 1000,
      async (session) => {
        await invoke('stats_session_save', { session });
        this.#readMs += session.activeMs;
      },
      Date.now, this.#notify,
    );
    this.#history = new JumpHistory(
      {
        pagesAway: (at) => this.#renderer?.pagesAway(at) ?? Infinity,
        inSight: (at) => (this.#renderer?.pagesAway(at) ?? Infinity) < this.#state.effectivePages,
      },
      closedHistories.take(book.id),
    );
    this.#search = new ReaderSearch({
      open: this.#goToHit,
      position: () => (this.#ready && this.#renderer ? this.#renderer.getLocator() : null),
      sectionChars: () => this.#sectionChars,
      colors: () => searchMarks(useSettings.getState().effectiveStyle.colors),
      progressAt: (at) => this.placeOf(at).progress,
      changed: (search) => this.#set({ search }),
    });
    const bridge = createLocatorBridge(0);
    this.notes = new ReaderNotes(book.id, host, {
      colors: () => noteMarks(useSettings.getState().effectiveStyle.colors),
      describe: (at) => {
        const known = this.placeOf(at).progress;
        const progress = known ?? progressOf(this.#weights(), { ...at, progress: 0 });
        return { chapter: chapterAt(this.#state, { ...at, progress }), progress, sure: known !== null };
      },
      cfi: (index, range) => {
        const cfi = book.format === 'epub' ? bridge.cfiFromRange?.(index, range) : null;
        return cfi && cfi.length <= 4096 ? cfi : null;
      },
      shows: (at) => this.showsPassage(at),
      start: () => (this.#ready && this.#renderer ? this.#renderer.getLocator() : null),
      match: () => {
        const hit = this.#ready ? this.#search.marked(this.#hitOnPage) : null;
        if (!hit) return null;
        const { sectionIndex, charOffset } = hit.locator;
        return { sectionIndex, charOffset, length: hit.length };
      },
      taken: (chord) =>
        Object.values(effectiveKeymap(useSettings.getState().settings.keybindings)).some((chords) => chords.includes(chord)),
    });
    this.#tracker.configure(stats.enabled, stats.idleTimeoutSec * 1000);
    this.#tracker.visibility(false);
    // A failed mark is retried on the next visit; nothing for the reader to act on.
    this.#memory = new ChapterMemory(book.id, chapterReadApi, undefined, (e) => console.warn('[reader] chapter memory', e));
    this.#state = {
      title: book.title,
      position: null,
      ready: false,
      chapter: null,
      toc: [],
      spans: [],
      reading: NONE,
      ordinal: null,
      measuring: false,
      readKeys: this.#memory.getSnapshot(),
      bookmarks: [],
      marks: [],
      cue: null,
      bookmarked: false,
      labels: [],
      history: this.#history.view(),
      estimates: NO_TIME_LEFT,
      effectivePages: 1,
      auto: { state: 'off', speed: useSettings.getState().settings.autoscroll.speed, visible: false },
      sizeLabel: { px: null, stamp: 0 },
      sidebar: { open: false, animate: false, tab: 'contents', focus: 0, field: 0 },
      search: null,
      appearance: { open: false, byKey: false },
      goto: false,
      end: null,
      fatal: null,
    };
  }

  // ───────────── store ─────────────

  getState = (): ReaderState => this.#state;
  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => void this.#listeners.delete(fn);
  };
  #set(patch: Partial<ReaderState>): void {
    if (this.#disposed) return;
    this.#state = { ...this.#state, ...patch };
    this.#listeners.forEach((fn) => fn());
  }
  /** Transient failure: a toast with user copy; reading goes on (#10). */
  #notify = (e: unknown): void => {
    if (this.#disposed || this.#state.fatal) return;
    console.warn('[reader]', e);
    toast.error(errorCopy(e), { id: isAppError(e) ? e.code : 'INTERNAL' });
  };
  /** Open/mount failure: the fatal panel (#10). */
  #fail = (e: unknown): void => {
    console.warn('[reader] open failed', e);
    this.#set({ fatal: { message: openFailureCopy(e), code: isAppError(e) ? e.code : null } });
  };

  // ───────────── lifecycle ─────────────

  /** Key router first (#19: Ctrl+W and the rest work while the book opens), then open. */
  start(): void {
    running.add(this);
    this.#listen();
    void this.#queue.run(() => this.#open()).catch(this.#fail);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#tracker.visibility(false);
    void this.save().catch(console.warn);
    closedHistories.keep(this.book.id, this.#history.snapshot());
    this.#disposed = true;
    running.delete(this);
    this.#queue.close();
    overlays.close(SIDEBAR);
    overlays.close(APPEARANCE);
    this.#memory.dispose();
    this.#auto?.stop();
    clearTimeout(this.#pillTimer);
    this.#cue.clear();
    cancelAnimationFrame(this.#marksFrame);
    this.#stops.forEach((stop) => stop());
    this.#stops = [];
    this.#search.dispose();
    this.reference.dispose();
    this.notes.dispose();
    void noteEditor.leave(this.book.id);
    this.#teardownRenderer();
    this.#source?.destroy();
    this.#listeners.clear();
  }

  #savePosition = async (): Promise<void> => {
    if (this.#repaging) await this.#persistence?.flush(); // written before the new pages are asked for
    else if (this.#persistence && this.#lastLocator) await this.#persistence.flush(this.#lastLocator);
  };

  /** Stop motion, then flush settings, stats and the last position. */
  async save(): Promise<void> {
    this.#stopMotion();
    this.#capture();
    await Promise.all([
      // Settings that cannot be written never hold the reader open: say so, the store tries again.
      flushSettings().catch(notifySettingsError),
      this.#tracker.flush(),
      this.#savePosition(),
    ]);
  }

  /**
   * The last writes before the book goes away (Back, Ctrl+W, the tray, quitting). Bounded and never
   * rejects: a write that fails or never answers is reported, but cannot keep the reader in the book.
   */
  leave = (): Promise<void> => {
    this.#leaving ??= this.#flushToLeave().finally(() => (this.#leaving = undefined));
    return this.#leaving;
  };

  async #flushToLeave(): Promise<void> {
    try {
      this.#stopMotion();
      this.#capture();
    } catch (e) {
      console.warn('[reader] leaving', e); // the last reported position is saved instead
    }
    let placeSaved = false;
    const failed: unknown[] = [];
    const note = (e: unknown) => void failed.push(e);
    await settleWithin(LEAVE_MS, [
      this.#savePosition().then(() => (placeSaved = true), note),
      flushSettings().catch(notifySettingsError),
      this.#tracker.flush().catch(note),
      noteEditor.leave(this.book.id), // says itself what fails, and keeps it
      this.#bookmarksWritten(), // what fails, or takes longer, is reported by the write itself
    ]);
    if (!placeSaved) {
      console.warn('[reader] position not saved', failed);
      toast.error('Your place in this book could not be saved. It may open at an earlier page next time.', {
        id: 'position-save',
      });
    } else if (failed.length) this.#notify(failed[0]);
  }

  back = (): void => {
    if (this.#leaving) return;
    void this.leave().then(() => this.#cb.onBack());
  };

  setSuspended(suspended: boolean): void {
    if (this.#suspended === suspended) return;
    this.#suspended = suspended;
    if (suspended) this.#auto?.pause();
    this.#visibility();
    this.#visitChapter();
    if (!suspended) this.#applyTxtIfDirty(); // N9: a global TXT change made in Settings, once
  }

  // ───────────── open, mount, transitions ─────────────

  async #open(): Promise<void> {
    await loadSettings();
    if (this.#disposed) return;
    const settings = useSettings.getState().settings;
    // A panel that would float over the text is never opened by itself.
    if (settings.ui.tocOpen && !this.#sidebarFloats('contents')) this.#openSidebar('contents', true);
    this.#persistence = new PositionPersistence(this.book.id, undefined, this.#notify);
    this.#memory.start();
    this.#stops.push(this.#memory.subscribe(() => this.#set({ readKeys: this.#memory.getSnapshot() })));
    void this.notes.load();
    const opened = this.#openedData ?? await invoke('book_open', { bookId: this.book.id });
    if (this.#disposed) return;
    const seed = opened.statsSeed;
    this.#readMs = seed.activeMs;
    if (settings.stats.enabled) this.#tracker.seed(seed.activeMs, seed.chars, seed.charsPerMin);
    let at = await this.#persistence.restore();
    if (this.#disposed) return;
    let measurement: { source: BookSource; cached: EpubSectionChars } | undefined;
    if (this.book.format === 'txt') {
      // A place that could not be saved before is moved with the pages only once it is stored.
      await this.#persistence.flush().catch(() => undefined);
      const manifest = await invoke('txt_prepare', { bookId: this.book.id });
      // Preparing moves the saved position when the pages are new.
      at = await this.#persistence.restore();
      if (this.#disposed) return;
      this.#useSource(txtSource(manifest, { title: this.book.title }), manifest);
    } else {
      const source = await epubSource(convertFileSrc(this.book.filePath));
      if (this.#disposed) return source.destroy();
      this.#useSource(source, null);
      this.#setPosition(at ?? { sectionIndex: 0, charOffset: 0, globalCharOffset: 0, cfi: null, progress: 0, snippet: '' });
      const cached = opened.epubMetrics!;
      const missing = cached.sectionChars.length !== source.sections.length || cached.sectionChars.some((n) => n === null);
      if (missing) measurement = { source, cached };
      else {
        this.#sectionChars = cached.sectionChars.map((n) => n ?? 0);
        this.#setTocBook({ offsets: new Map(Object.entries(cached.tocFragmentOffsets)) });
      }
    }
    this.#setBookmarks((await invoke('bookmarks_list', { bookId: this.book.id })) ?? []);
    if (this.#disposed) return;
    await this.#mount(at ?? null);
    if (this.#disposed) return;
    if (measurement) void this.#measure(measurement.source, measurement.cached)
      .catch((e) => console.warn('[reader] EPUB measurement', e));
    this.#applyTxtIfDirty();
    void this.#visitNote();
  }

  /**
   * The book was opened for one of its highlights: a jump, so Back leads to where the reader was.
   * Whoever reads on or goes elsewhere before its place is known stays there.
   */
  async #visitNote(): Promise<void> {
    const id = takeNoteVisit(this.book.id);
    if (!id) return;
    const visit = ++this.#noteVisit;
    const at = await this.notes.whenPlaced(id);
    if (visit === this.#noteVisit) this.#goToNote(id, at);
  }
  #goToNote(id: string, at: Locator | null): void {
    if (this.#disposed) return;
    if (at) return this.#goToPlace(at);
    const { unread, unsure } = this.notes.getState();
    toast(
      unread.has(id)
        ? 'Part of the book could not be read, so this passage has not been found yet.'
        : unsure.has(id)
          ? 'The words of this passage are also in other places, and which one you marked is no longer certain. You can read it in the Notes tab.'
          : 'This passage can’t be found in the text as it is now. Its note is in the Notes tab.',
      { id: 'place' },
    );
  }

  /** Refine progress in place: the bridge reads the new weights without remounting or navigating. */
  async #measure(source: BookSource, cached: EpubSectionChars): Promise<void> {
    const cancelled = () => this.#disposed || this.#source !== source;
    const metrics = await measureEpubSections(source, cached,
      (e) => console.warn('[reader] EPUB section measurement', e), cancelled);
    if (!metrics || cancelled()) return;
    this.#sectionChars = metrics.sectionChars.map((n) => n ?? 0);
    this.#setTocBook({ offsets: new Map(Object.entries(metrics.tocFragmentOffsets)) });
    // Re-read the live position with real weights. Treat the basis change as a jump for stats.
    const weights = this.#weights();
    this.#history.rescale((at) => progressOf(weights, at));
    if (this.#ready && this.#renderer) this.#relocated(this.#renderer.getLocator(), 'measured');
    this.#tick();
    this.notes.refresh();
    void invoke('book_set_section_chars', { bookId: this.book.id, metrics })
      .catch((e) => console.warn('[reader] save EPUB measurements', e));
  }

  /** A new source: title/TOC and byte-size progress placeholders until a cold EPUB is measured. */
  #useSource(source: BookSource, manifest: TxtManifest | null): void {
    this.#search.useSource(source);
    this.reference.useSource(source);
    this.notes.useSource(source);
    this.#source?.destroy();
    this.#source = source;
    this.#manifest = manifest;
    this.#sectionChars = manifest ? manifest.sections.map((s) => s.chars) : null;
    this.#setTocBook({ pending: !manifest });
    if (manifest) void this.#memory.load(); // txt_prepare moved the read marks to these pages
    this.#set({ title: source.metadata.title || this.book.title, toc: source.toc });
  }

  #setTocBook(extra: Pick<TocBookInfo, 'offsets' | 'pending'>): void {
    const source = this.#source!;
    const manifest = this.#manifest;
    this.#tocBook = {
      resolve: (href) => source.resolveHref(href)?.index ?? null,
      weights: this.#weights(),
      chapterKey: manifest
        ? (start) => txtChapterKey(manifest.encoding, manifest.sections[start]?.startChar ?? start)
        : chapterKeyFor,
      ...extra,
    };
    const spans = buildTocSpans(source.toc, this.#tocBook);
    this.#set({ spans, labels: sectionChapterLabels(source), measuring: !!extra.pending });
    this.#setPosition(this.#state.position);
  }

  async #mount(at: Locator | null): Promise<void> {
    const settings = useSettings.getState().settings;
    const style = useSettings.getState().effectiveStyle;
    this.#layout = layoutOf(settings);
    const source = this.#source!;
    const { renderer } = createRenderer(
      this.#layout,
      {
        locatorBridge: this.#manifest
          ? createTxtLocatorBridge(this.#manifest)
          : createLocatorBridge(source.sections.length, () => this.#sectionChars, contentsAnchors(source)),
        pageOverlapLines: settings.scroll.pageOverlapLines,
        barsStay: this.#barsStay,
        minSpreadWidthPx: settings.layout.minSpreadWidthPx,
      },
    );
    this.#renderer = renderer;
    this.#styleDirty = false;
    this.#rendererStops = [
      renderer.on('relocate', ({ locator, reason }) => this.#relocated(locator, reason)),
      renderer.on('load', (event) => {
        this.#scheduleMarks();
        this.#search.loaded(event);
        this.notes.loaded(event);
        this.#cb.onSection?.(event, source);
      }),
      renderer.on('pastEnd', () => this.#end.asked() && this.showEnd()),
      renderer.on('layout', this.#scheduleMarks),
      renderer.on('spread', ({ pagesPerView }) => this.#set({ effectivePages: pagesPerView })),
    ];
    try {
      await renderer.mount(
        this.#host, source,
        compileStyle(style, { styleOverride: settings.epub.styleOverride, format: this.book.format }),
        at ?? undefined,
      );
    } catch (e) {
      this.#teardownRenderer();
      this.#fail(e);
      throw e;
    }
    if (this.#disposed || this.#renderer !== renderer) return;
    const latest = useSettings.getState().settings;
    renderer.setMinSpreadWidth(latest.layout.minSpreadWidthPx);
    if (renderer.kind === 'continuous') renderer.setPageOverlapLines(latest.scroll.pageOverlapLines);
    this.#scroller = new SmoothScroller(renderer, latest.scroll, undefined, this.#motionQuery.matches);
    this.#auto = new AutoScroller(renderer, latest.autoscroll, this.#motionQuery.matches, (state) =>
      this.#autoChanged(state),
    );
    this.#ready = true;
    this.#search.mounted();
    this.notes.mounted();
    this.#set({ ready: true, effectivePages: renderer.getEffectivePagesPerView() });
    this.#visibility();
    this.#scheduleMarks();
    this.#focusIfNobodyHas();
    const asked = this.#asked;
    this.#asked = null;
    if (!overlays.covering()) asked?.();
    // Settings that changed while mounting are applied by the queued transitions they scheduled.
  }

  #teardownRenderer(): void {
    this.#ready = false;
    this.notes.unmounted();
    this.#trip = null;
    this.#auto?.stop();
    this.#auto = null;
    this.#scroller?.stop();
    this.#scroller = null;
    this.#rendererStops.forEach((stop) => stop());
    this.#rendererStops = [];
    this.#renderer?.destroy();
    this.#renderer = null;
  }

  /** Current live locator (kept in #lastLocator for the final save). */
  #capture(): Locator | null {
    if (this.#ready && this.#renderer && this.#host.isConnected) this.#lastLocator = this.#renderer.getLocator();
    return this.#lastLocator;
  }

  /** Remount with the latest layout (one page / filmstrip / flow), keeping the position. */
  async #applyLayout(): Promise<void> {
    const layout = layoutOf(useSettings.getState().settings);
    if (!this.#renderer || chooseRenderer(layout) === chooseRenderer(this.#layout)) return;
    this.#stopMotion();
    const saved = this.#capture();
    if (saved) await this.#persistence?.flush(saved).catch(this.#notify);
    if (this.#disposed) return;
    const at = this.#capture(); // the reader may have read on while it was written
    this.#teardownRenderer();
    await this.#mount(at);
  }

  /** TXT re-split (encoding / chapter rules), from the book's dialog or a global TXT setting. */
  async #resplit(patch?: TxtPrefsPatch): Promise<boolean> {
    if (!this.#renderer) return false;
    await this.#bookmarksWritten();
    if (this.#disposed || !this.#renderer) return false;
    let manifest: TxtManifest;
    let at: Locator | null;
    let rows: Bookmark[] | null;
    try {
      const saved = this.#capture();
      const written = this.save();
      this.#repaging = true;
      await written;
      await this.#bookmarksWritten(); // txt_prepare moves what is stored by now
      this.#late = new Map();
      manifest = patch
        ? (await prepareTxtPreferences(this.book.id, patch)).manifest
        : await invoke('txt_prepare', { bookId: this.book.id });
      const sameText = manifest.encoding === this.#manifest?.encoding;
      await this.#moveLateBookmarks(manifest, saved); // also when the book is closed by now
      if (this.#disposed) return false;
      // Reading may have continued while the text was prepared: take the latest position. If it did
      // not, the saved one is better, because txt_prepare moved it exactly to the new pages. So it
      // is in another encoding, where the offsets of the old pages lead elsewhere.
      at = this.#capture();
      if (at && (at.globalCharOffset === saved?.globalCharOffset || !sameText))
        at = (await this.#persistence?.restore().catch(() => null)) ?? at;
      // The bookmarks moved with the position. They are shown with the new pages: Ctrl+D still
      // belongs to the old ones, and what it writes meanwhile has to be in the list.
      let writes: Promise<void>;
      do {
        await this.#moveLateBookmarks(manifest, saved);
        writes = this.#bookmarkWrites;
        rows = await invoke('bookmarks_list', { bookId: this.book.id }).catch((e) => (this.#notify(e), null));
        if (this.#disposed) return false;
      } while (writes !== this.#bookmarkWrites);
      this.#lastLocator = at; // what leaving the book before the new pages are up must save
    } finally {
      this.#repaging = false;
      this.#late = null;
    }
    this.#teardownRenderer();
    this.#useSource(txtSource(manifest, { title: this.book.title }), manifest);
    this.#setBookmarks(rows ?? [...this.#state.bookmarks]);
    await this.#mount(at);
    return !this.#disposed && this.#ready;
  }

  /**
   * Bookmarks written after txt_prepare had moved the others still point into the old pages. They get
   * their place on the new ones. In a text that was decoded anew it is found by its words or where it
   * was the reading position, which moved; any other bookmark is taken back, and the reader is told.
   */
  async #moveLateBookmarks(manifest: TxtManifest, saved: Locator | null): Promise<void> {
    await this.#bookmarksWritten();
    const late = this.#late;
    if (!late?.size) return;
    this.#late = new Map();
    const sameText = manifest.encoding === this.#manifest?.encoding;
    const source = txtSource(manifest, { title: this.book.title });
    let lost = false;
    try {
      for (const { id, locator, chapterTitle } of (await invoke('bookmarks_list', { bookId: this.book.id })) ?? []) {
        const was = late.get(id);
        if (!was || PLACE.some((key) => was[key] !== locator[key])) continue; // removed or moved
        let to = await placeOnNewPages(source, manifest, was, sameText).catch(() => null);
        if (!to && sameText) continue; // the offset in the text still leads there
        if (!to && saved && samePlace(was, saved)) to = (await this.#persistence?.restore().catch(() => null)) ?? null;
        if (to)
          await invoke('bookmark_add', {
            bookId: this.book.id,
            locator: to,
            chapterTitle: manifest.sections[to.sectionIndex]?.title ?? chapterTitle,
            snippet: bookmarkSnippet(to),
          });
        else lost = true;
        await invoke('bookmark_remove', { bookmarkId: id });
      }
    } catch (e) {
      this.#bookmarkFailed(e);
    } finally {
      source.destroy();
    }
    if (lost)
      toast.error('A bookmark could not be moved to the text in its new encoding. Please add it again.', { id: 'bookmark-lost' });
  }

  /** The book's Text Encoding / Chapter Detection dialog. Rejects for the dialog to show. */
  applyTxtPrefs(patch: TxtPrefsPatch): Promise<void> {
    return this.#queue.run(() => this.#resplit(patch)).then(() => undefined);
  }

  /** N9: a global TXT setting changed: mark dirty, re-split once (never while Settings is open). */
  #applyTxtIfDirty(): void {
    if (this.#txtApplied === this.#txtRevision || this.#suspended || this.book.format !== 'txt') return;
    void this.#queue
      .run(async () => {
        if (this.#txtApplied === this.#txtRevision || this.#suspended) return;
        await flushSettings();
        const revision = this.#txtRevision;
        if (await this.#resplit()) this.#txtApplied = revision;
      })
      .catch(this.#notify);
  }

  #applyStyle(): void {
    this.#styleDirty = true;
    void this.#queue
      .run(async () => {
        if (!this.#styleDirty || !this.#renderer || !this.#ready) return;
        this.#styleDirty = false;
        const s = useSettings.getState();
        await this.#renderer.setStyle(
          compileStyle(s.effectiveStyle, { styleOverride: s.settings.epub.styleOverride, format: this.book.format }),
        );
      })
      .catch(this.#notify);
  }

  // Position and chapter state.

  #relocated(locator: Locator, reason: RelocateReason | 'measured'): void {
    if (this.#disposed || !this.#host.isConnected) return;
    const before = this.#lastLocator;
    this.#lastLocator = locator;
    // Up to a screen and a half counts as reading on (an estimate: page turns must not fall outside).
    this.#tracker.relocate(locator, this.#screenChars(locator) * 1.5,
      this.#jump || reason !== 'scroll' || !this.#ready || this.#state.measuring);
    this.#jump = false;
    if (reason === 'goto') {
      const trip = this.#trip?.arrived ? null : this.#trip;
      if (trip) trip.arrived = true;
      const far = !!before && (this.#renderer?.pagesAway(before) ?? 0) >= this.#state.effectivePages;
      if (far && !trip?.quiet && (trip?.line || locator.progress < 1)) this.#cue.show(trip?.line ?? locator);
      else this.#cue.clear();
      this.#history.arrived(locator, before);
    } else if (reason === 'scroll') {
      this.#history.scrolled(locator);
    }
    this.#search.moved(reason, this.#hitOnPage);
    this.#publishHistory();
    this.#end.relocated(locator.progress >= 1);
    this.#scheduleMarks();
    this.#setPosition(locator);
    if (this.#ready && !this.#repaging) this.#persistence?.schedule(locator);
  }

  /** An estimate, for the reading stats only: what counts as one page read. */
  #screenChars(at: Locator): number {
    const style = compileStyle(useSettings.getState().effectiveStyle);
    return screenChars({
      ...style,
      widthPx: this.#host.clientWidth || 800,
      heightPx: this.#renderer?.getViewportHeight() ?? 0,
      pages: this.#state.effectivePages,
      cjk: isCjk(this.#source?.metadata.language, at.snippet),
    });
  }

  /** Section weights of every progress value: from measured chars, or file sizes until they are known. */
  #weights(): readonly number[] {
    if (this.#sectionChars) return sectionWeights(this.#sectionChars);
    return this.#source?.sections.map((s) => s.size) ?? [];
  }

  /** The position and everything derived from it, computed once (#14). */
  #setPosition(position: Locator | null): void {
    const spans = this.#state.spans;
    const reading = position ? classifyToc(spans, position) : NONE;
    this.#set({ position, reading, chapter: chapterAt(this.#state, position), ordinal: tocOrdinal(spans, reading.currentKey) });
    this.#visitChapter();
  }

  /** Chapter visit memory: the dwell counts only while the text is shown and the chapter is sure. */
  #visitChapter(): void {
    const { reading, measuring } = this.#state;
    this.#memory.visit(this.#suspended || measuring ? null : reading.currentChapterKey);
  }

  navigate = (target: GoToTarget): void => {
    if (!this.#ready || !this.#renderer) return;
    this.#stopMotion();
    this.#search.leave();
    this.#history.begin(this.#renderer.getLocator());
    this.#travel(this.#renderer.goTo(target), 'progress' in target && isBookEnd(target));
  };

  /**
   * On the way to a place. The renderer reports the arrival before `move` is over; only the edge of
   * a section close by is glided to (scroll flow), and that arrives as scrolling. No arrival at all
   * means that the place cannot be shown. `quiet`: the target needs no tick beside it (ArrivalCue).
   * `line`: where the tick goes when the target is not the first line of the view.
   */
  #travel(move: Promise<void>, toEdge: boolean, quiet = toEdge, line: Locator | null = null): void {
    this.#noteVisit++;
    const trip = { arrived: false, left: false, quiet, line };
    this.#trip = trip;
    this.#jump = true;
    void move
      .then(() => {
        const renderer = this.#renderer;
        if (this.#trip !== trip || trip.arrived || !renderer) return;
        if (toEdge && renderer.kind === 'continuous') this.#history.glides(renderer.getLocator());
        else {
          this.#history.failed();
          this.#jump = false;
          if (!trip.left) toast.error('This part of the book could not be opened.', { id: 'place' });
        }
        this.#publishHistory();
      })
      .catch((e) => {
        if (this.#trip === trip) this.#history.failed();
        this.#notify(e);
      });
  }

  /** The reader moves by themselves: that is reading on, whatever jump was still under way. */
  #takeOver(): void {
    this.#noteVisit++;
    this.#search.cancelStep();
    this.#history.cancel();
    if (this.#trip) this.#trip.left = true;
    if (this.#renderer?.kind === 'paged') this.#cue.clear(); // the page slides away under it
  }

  /** Start or end of a section (Home/End, Ctrl+Home/End). */
  #goToEdge(index: number, at: 'start' | 'end'): void {
    const renderer = this.#renderer;
    if (!this.#ready || !renderer) return;
    this.#scroller?.stop();
    this.#search.leave();
    this.#history.begin(renderer.getLocator());
    this.#travel(renderer.goToSectionEdge(index, at), true);
  }

  /** Home and End: the chapter of the contents the reader is in, not the file (chapterBounds). */
  #goToChapterEdge(edge: 'start' | 'end'): void {
    const renderer = this.#renderer;
    if (!this.#ready || !renderer) return;
    const { start, end } = chapterBounds(this.#state.spans, renderer.getLocator(), renderer.sectionCount);
    if (edge === 'start' && !start.href) return this.#goToEdge(start.index, 'start');
    this.#scroller?.stop();
    this.#search.leave();
    this.#history.begin(renderer.getLocator());
    if (edge === 'end') this.#travel(renderer.goToChapterEnd(start, end), true);
    else this.#travel(renderer.goTo({ href: start.href! }), false, true);
  }

  /** Contents and bookmark rows: a panel that floats over the text has done its job once used. */
  navigateHref = (href: string): void => {
    this.navigate({ href });
    this.#closeFloatingSidebar();
  };
  openBookmark = (id: string): void => {
    const row = this.#state.bookmarks.find((b) => b.id === id);
    if (!row) return;
    this.navigate(row.locator);
    this.#closeFloatingSidebar();
  };

  #hitOnPage = (hit: SearchHit): boolean => !!this.#renderer?.getLocatorRect(hit.locator);
  /** The search goes to a match, unless it can be read where it is. */
  #goToHit = (hit: Pick<SearchHit, 'locator'>): void => {
    if (this.#ready) this.notes.deselect(); // a highlight or a note is meant for the match now
    this.#goToText(hit, true);
  };
  #goToText(hit: Pick<SearchHit, 'locator'>, stepping: boolean): void {
    const renderer = this.#renderer;
    if (!this.#ready || !renderer) return;
    this.#stopMotion();
    this.#noteVisit++; // also when there is nothing to go to: this is what the reader wants to see
    if (hitInView(renderer, hit, this.#host)) return;
    this.#history.begin(renderer.getLocator(), stepping);
    // A match is marked itself; a passage gets the tick, wherever in the view it lands.
    this.#travel(showHit(renderer, hit, this.#host), false, stepping, hit.locator);
  }
  /** Enter in the search field, F3 anywhere: the next (1) or previous (-1) match. */
  stepSearch = (dir: 1 | -1): void => {
    this.#noteVisit++; // the match may still have to be found
    this.#state.search?.step(dir);
  };
  /** A row of the results: a panel that lies over the text makes way for the match. */
  openHit = (hit: SearchHit): void => {
    this.#state.search?.open(hit);
    this.#closeFloatingSidebar();
  };

  #goToPlace(locator: Locator): void {
    this.#search.leave();
    this.#goToText({ locator }, false);
  }
  /** The place of the passage kept beside the page. */
  goToPassage = (target: GoToTarget): void => {
    if ('href' in target) this.navigate(target);
    else this.#goToPlace(target);
    this.focusText();
  };
  /**
   * A row of the Notes tab. A TXT that was just divided anew is looked through first: the place that
   * is stored is one on the old pages. Whoever reads on or goes elsewhere meanwhile stays there.
   */
  openNote = (id: string): void => {
    this.notes.setOpened(id);
    const visit = ++this.#noteVisit;
    const go = (at: Locator | null) => {
      this.#goToNote(id, at);
      if (at) this.#closeFloatingSidebar();
    };
    const at = this.notes.locatorOf(id);
    if (at) go(at);
    else
      void this.notes.whenPlaced(id).then((found) => {
        if (visit === this.#noteVisit) go(found);
      });
  };
  #noteVisit = 0;
  /** Whether a passage can be read on the page shown, so that there is nothing to go to. */
  showsPassage = (target: GoToTarget): boolean =>
    this.#ready && !!this.#renderer && !('href' in target) &&
    hitInView(this.#renderer, { locator: target }, this.#host);
  /** The book as a quotation names it. */
  credits = (): { title: string; author: string | null; language: string | null } => {
    const { author, language } = this.#source?.metadata ?? {};
    return {
      title: this.#state.title,
      author: this.book.author || author || null,
      language: language || this.book.language,
    };
  };
  /** Where a piece of text is: its chapter and its progress, null while they are not known for certain. */
  placeOf = (at: TextPoint): { chapter: string | null; progress: number | null } => {
    if (!this.#sectionChars || this.#state.measuring) return { chapter: null, progress: null };
    const progress = progressOf(this.#sectionChars, { ...at, progress: 0 });
    const { currentKey } = classifyToc(this.#state.spans, { ...at, progress });
    return { chapter: currentKey && tocLabelAt(this.#state.toc, currentKey), progress };
  };

  /** The progress bar and the go-to field: a fraction of the book. */
  goToProgress = (progress: number): void => this.navigate(locatorAt(this.#weights(), progress));
  /**
   * The chapter of a remembered place. The sections of a TXT are another set after its chapters were
   * detected again; the offset in the whole text still says where the place is.
   */
  chapterOf = (at: Locator): string | null => {
    const here = this.#manifest && at.globalCharOffset !== null
      ? createTxtLocatorBridge(this.#manifest).fromGlobalCharOffset!(at.globalCharOffset)
      : at;
    return here && chapterAt(this.#state, { ...here, progress: at.progress });
  };
  chapterAtProgress = (progress: number): string | null =>
    this.#source ? chapterAt(this.#state, positionAt(this.#weights(), progress)) : null;

  /** The contents entry there; null before the first, undefined while the entries are being located. */
  entryAtProgress = (progress: number): string | null | undefined => {
    const { currentKey, unsure } = classifyToc(this.#state.spans, positionAt(this.#weights(), progress));
    return unsure ? undefined : currentKey;
  };

  /** One step through the jump history (the Back pill, Alt+Left / Alt+Right, mouse back/forward). */
  stepHistory = (direction: 'back' | 'forward'): void => {
    if (!this.#ready || !this.#renderer) return;
    this.#stopMotion();
    this.#search.leave();
    const to = this.#history.step(direction, this.#renderer.getLocator());
    if (to) this.#travel(this.#renderer.goTo(to), isBookEnd(to));
  };
  /** The chapter the Back pill leads to. */
  backChapter = (): string | null => {
    const to = this.#history.backTo();
    return to && this.chapterOf(to);
  };
  dismissBackOffer = (): void => {
    this.#history.dismiss();
    this.#publishHistory();
  };
  #publishHistory(): void {
    const next = this.#history.view();
    const now = this.#state.history;
    if (next.back !== now.back || next.forward !== now.forward || next.offer !== now.offer) this.#set({ history: next });
  }

  setGoto = (open: boolean, byKey = false): void => {
    if (open && !this.#ready) return;
    this.#stopMotion();
    if (open) this.#gotoFrom = byKey ? focused() : null;
    this.#set({ goto: open });
  };
  /** Where the focus goes when "Go to" closes. `left`: a place was chosen. */
  gotoHome = (left: boolean): HTMLElement => backTo(this.#gotoFrom, left) ?? this.#host;

  // ───────────── the end of the book ─────────────

  showEnd = (): void => {
    if (this.#state.end || this.#endAsked) return;
    this.#endAsked = true;
    this.#stopMotion();
    // The session so far belongs to the time shown; a slow write must not hold the panel up.
    void settleWithin(300, [this.#tracker.flush()]).then(() => {
      this.#endAsked = false;
      if ((this.#state.position?.progress ?? 0) < 1) return; // gone back meanwhile
      this.#set({ end: { readMs: useSettings.getState().settings.stats.enabled ? this.#readMs : null } });
    });
  };
  closeEnd = (): void => this.#set({ end: null });
  readAgain = (): void => {
    this.closeEnd();
    this.#goToEdge(0, 'start');
  };

  // ───────────── bookmarks (N8: the locator the footer shows) ─────────────

  #setBookmarks(rows: Bookmark[]): void {
    const fixed = rows.map((row) => {
      const locator = withoutFalseEnd(row.locator);
      return locator === row.locator ? row : { ...row, locator, progress: locator.progress };
    });
    const bookmarks = sortBookmarks(fixed);
    if (this.#disposed) this.#state = { ...this.#state, bookmarks }; // for the writes still to come
    else this.#set({ bookmarks });
    this.#scheduleMarks();
  }

  /** What the reader asked for is written also when the book is closed by then. */
  #enqueueBookmark(write: () => Promise<void>): void {
    this.#bookmarkWrites = this.#bookmarkWrites.then(write).catch(this.#bookmarkFailed);
  }
  #bookmarkFailed = (e: unknown): void => {
    if (!this.#disposed) return this.#notify(e);
    console.warn('[reader] bookmark', e);
    toast.error(errorCopy(e), { id: 'bookmark-write' });
  };

  /** Every write asked for so far, and what is asked for until they are done. */
  async #bookmarksWritten(): Promise<void> {
    let last: Promise<void>;
    do await (last = this.#bookmarkWrites);
    while (last !== this.#bookmarkWrites);
  }

  async #addBookmark(args: Pick<Bookmark, 'locator' | 'chapterTitle' | 'snippet'>): Promise<void> {
    const added = await invoke('bookmark_add', { bookId: this.book.id, ...args });
    this.#late?.set(added.id, args.locator);
    // Undo can come from the library, or after the same book was opened again.
    for (const s of new Set([this, ...running]))
      if (s.book.id === this.book.id) s.#setBookmarks([...s.#state.bookmarks.filter((b) => b.id !== added.id), added]);
  }

  /** Each removal keeps its own message, so that a later one never takes away its Undo. */
  async #removeBookmarks(rows: readonly Bookmark[]): Promise<void> {
    const removed: Bookmark[] = [];
    try {
      for (const row of rows) {
        await invoke('bookmark_remove', { bookmarkId: row.id });
        removed.push(row);
        this.#setBookmarks(this.#state.bookmarks.filter((b) => b.id !== row.id));
      }
    } finally {
      if (removed.length)
        toast(removed.length > 1 ? `${removed.length} bookmarks deleted` : 'Bookmark deleted', {
          id: `bookmark-deleted-${removed[0]!.id}`,
          action: { label: 'Undo', onClick: () => void this.#restoreBookmarks(removed) },
        });
    }
  }

  /** Undo. It stays on screen after the book is closed and works there too. */
  #restoreBookmarks(rows: readonly Bookmark[]): Promise<void> {
    return (this.#bookmarkWrites = this.#bookmarkWrites.then(async () => {
      try {
        for (const { locator, chapterTitle, snippet } of rows)
          await this.#addBookmark({ locator, chapterTitle, snippet });
      } catch (e) {
        console.warn('[reader] bookmark undo', e);
        toast.error('The bookmark could not be restored.', { id: 'bookmark-undo' });
      }
    }));
  }

  deleteBookmark = (id: string): void =>
    this.#enqueueBookmark(async () => {
      const row = this.#state.bookmarks.find((b) => b.id === id);
      if (row) await this.#removeBookmarks([row]);
    });

  /**
   * Removes what is bookmarked on this page, else bookmarks its first line. The page is the one on
   * screen now: an earlier write can take long, and by then another one is shown. It is written at
   * once also while a TXT gets new pages, so that closing the book cannot lose it.
   */
  toggleBookmark = (): void => {
    const renderer = this.#renderer;
    if (!this.#ready || !renderer) return;
    const locator = renderer.getLocator();
    const here = this.#withPicture(locator)!;
    const chapterTitle = chapterAt(this.#state, locator);
    const shown = [...this.#state.bookmarks.map((row) => row.locator), ...this.#marking].filter((at) => renderer.getLocatorRect(at));
    this.#marking.add(locator);
    this.#enqueueBookmark(async () => {
      try {
        const rows = bookmarksInView(this.#state.bookmarks, here, (at) => shown.some((place) => samePlace(place, at)));
        if (rows.length) return await this.#removeBookmarks(rows);
        await this.#addBookmark({ locator, chapterTitle, snippet: bookmarkSnippet(locator) });
        if (!this.#disposed) toast('Bookmark added', { id: 'bookmark-added', duration: 2000 });
      } finally {
        this.#marking.delete(locator);
      }
    });
  };

  /** An end of the book without text names no picture (isBookEnd). To compare places it gets the one shown. */
  #withPicture(at: Locator | null): Locator | null {
    return at && isBookEnd(at) && !at.cfi && !at.snippet ? { ...at, cfi: this.#renderer?.getAnchorCfi() ?? null } : at;
  }

  /** Margin marks of the bookmarks on screen; published only when they change (#1). */
  #scheduleMarks = (): void => {
    if (this.#marksFrame || this.#disposed) return;
    this.#marksFrame = requestAnimationFrame(() => {
      this.#marksFrame = 0;
      if (this.#disposed) return;
      const bounds = this.#host.getBoundingClientRect();
      const marks: Mark[] = [];
      const here = bookmarksInView(this.#state.bookmarks, this.#withPicture(this.#lastLocator), () => false);
      for (const row of this.#state.bookmarks) {
        const rect = this.#renderer?.getLocatorRect(row.locator);
        if (rect)
          marks.push({
            id: row.id,
            left: Math.max(bounds.left, rect.marginLeft - 18) - bounds.left,
            top: Math.max(bounds.top, rect.top) - bounds.top,
          });
      }
      const cue = this.#cue.place((at) => this.#renderer?.getLocatorRect(at) ?? null, bounds);
      if (!sameCue(cue, this.#state.cue)) this.#set({ cue });
      const bookmarked = marks.length > 0 || here.length > 0;
      if (bookmarked !== this.#state.bookmarked || !sameMarks(marks, this.#state.marks)) this.#set({ marks, bookmarked });
    });
  };

  // ───────────── panels (overlay store, #13) ─────────────

  /** In a narrow window the sidebar floats over the text; from there on it pushes the text aside. */
  #sidebarFloats = (tab: SidebarTab = this.#state.sidebar.tab): boolean =>
    sidebarModeFor(window.innerWidth, tab === 'search' && !this.#state.appearance.open) === 'overlay';
  /** Only a panel beside the text is remembered: one that floats is opened for a single use. */
  #rememberSidebar(open: boolean): void {
    if (this.#sidebarFloats('contents') || useSettings.getState().settings.ui.tocOpen === open) return;
    useSettings.getState().patch({ ui: { tocOpen: open } });
  }
  #closeFloatingSidebar(): boolean {
    if (!this.#state.sidebar.open || !this.#sidebarFloats()) return false;
    this.closeSidebar(false);
    return true;
  }

  /** The focus goes into the sidebar: Escape leads back to where a key took it from. */
  #enterSidebar(byKey: boolean): void {
    const from = focused();
    if (from?.id === GOTO_FIELD) this.#sidebarFrom = this.#gotoFrom;
    else if (!inSidebar(from)) this.#sidebarFrom = byKey ? from : null;
  }

  /** The one place where the sidebar changes: what is remembered and marked goes with it. */
  #setSidebar(patch: Partial<ReaderState['sidebar']>): void {
    const before = this.#state.sidebar;
    const sidebar = { ...before, ...patch };
    if (sidebar.open) this.reference.setOpen(false); // one thing at a time over the text
    this.#set({ sidebar });
    // A search is for a single use too: it never opens by itself with the next book.
    if (!sidebar.open || sidebar.tab !== 'search') this.#rememberSidebar(sidebar.open);
    const searched = before.open && before.tab === 'search';
    if (sidebar.open && sidebar.tab === 'search') this.#search.show(true);
    // The other tabs leave the match alone that F3 marked while the search was closed.
    else if (searched && !sidebar.open && this.#sidebarFloats('search')) this.#search.keepCurrent();
    else if (searched) this.#search.show(false);
  }

  #openSidebar(tab: SidebarTab, byKey: boolean): void {
    this.#setSidebar({ open: true, animate: !byKey, tab });
    overlays.open({ id: SIDEBAR, kind: 'panel', close: () => this.closeSidebar(true) });
  }

  /** `toggle`: asked for again, the tab that is shown closes. */
  showSidebar = (tab: SidebarTab, byKey: boolean, toggle = false): void => {
    this.#asked = null;
    const { open, tab: shown } = this.#state.sidebar;
    if (toggle && open && shown === tab) return this.closeSidebar(byKey);
    if (byKey) this.#enterSidebar(true);
    if (open) this.#setSidebar({ tab });
    else this.#openSidebar(tab, byKey);
    if (byKey) this.#setSidebar({ focus: this.#state.sidebar.focus + 1 });
  };

  /** The sidebar button of the title bar: closes it whatever it shows. */
  toggleSidebar = (): void => {
    if (this.#state.sidebar.open) this.closeSidebar(false);
    else this.showSidebar('contents', false);
  };

  /**
   * Ctrl+F, the toolbar, or `text` from the context menu: the cursor goes to the search field.
   * `before`: only what comes before that place is searched (earlier mentions).
   */
  openSearch = (byKey: boolean, text?: string, before?: TextPoint): void => {
    if (!this.#source) return;
    if (text !== undefined && before) this.#search.searchEarlier(text, before);
    else if (text !== undefined) this.#search.searchBook(text);
    this.showSidebar('search', false);
    this.#enterSidebar(byKey);
    this.#setSidebar({ animate: !byKey, field: ++this.#fieldStamp });
  };
  setSearchScope = (scope: SearchScope): void => this.#search.setScope(scope);
  /** The toolbar button. */
  toggleSearch = (): void => {
    const { open, tab } = this.#state.sidebar;
    if (open && tab === 'search') this.closeSidebar(false);
    else this.openSearch(false);
  };

  /** Escape in the search field. */
  closeSearch = (): void => this.closeSidebar(true);

  /** `byKey`: moving along the tabs with the arrows keeps the focus there. */
  setSidebarTab = (tab: SidebarTab, byKey = false): void =>
    this.#setSidebar({ tab, field: tab === 'search' && !byKey ? ++this.#fieldStamp : 0 });

  closeSidebar = (byKey: boolean): void => {
    overlays.close(SIDEBAR);
    if (!this.#state.sidebar.open) return;
    const at = focused(); // before it closes: what is inert loses the focus
    const to = backTo(inSidebar(at) ? this.#sidebarFrom : at?.closest('[data-note-card]') ? at : null, !byKey);
    this.#sidebarFrom = null;
    this.#setSidebar({ open: false, animate: !byKey, field: 0 });
    to?.focus({ preventScroll: true });
    if (!to || focused() !== to) this.focusText(); // the chrome's idle rule can hide the bar again
  };

  /** Hands the keyboard back to the text. */
  focusText = (): void => this.#host.focus({ preventScroll: true });

  /** The text is there: the keyboard belongs to it, unless a control, a panel or a dialog has it. */
  #focusIfNobodyHas(): void {
    const focused = document.activeElement;
    if ((!focused || focused === document.body) && !this.#suspended && !overlays.covering()) this.focusText();
  }

  toggleAppearance = (byKey: boolean): void => {
    this.#asked = null;
    if (this.#state.appearance.open) return this.closeAppearance(byKey);
    this.reference.setOpen(false);
    this.#set({ appearance: { open: true, byKey } });
    overlays.open({ id: APPEARANCE, kind: 'panel', close: () => this.closeAppearance(true) });
  };

  closeAppearance = (byKey = false): void => {
    overlays.close(APPEARANCE);
    if (!this.#state.appearance.open) return;
    this.#set({ appearance: { open: false, byKey } });
    this.focusText();
  };

  /** A press on the text closes what lies over it; true = the press is consumed. */
  closePanelsOnPress = (): boolean => {
    const reference = this.reference.getState().open;
    this.reference.setOpen(false);
    const closed = this.#closeFloatingSidebar() || reference;
    if (!this.#state.appearance.open) return closed;
    this.closeAppearance(false);
    return true;
  };

  /** The passage kept beside the page, where it has to lie over the text. */
  openReference = (byKey = false): void => {
    this.closePanelsOnPress();
    this.reference.setOpen(true, byKey);
  };

  /** H, "Keep toolbar visible": for every book, until it is turned off. */
  #togglePinned(): void {
    const { settings, patch } = useSettings.getState();
    patch({ chrome: { pinned: !settings.chrome.pinned } });
  }
  /** The bars lie over the text for as long as it is read (ReaderView keeps them up for both panels). */
  #barsStay = (): boolean =>
    useSettings.getState().settings.chrome.pinned || this.#state.sidebar.open || this.#state.appearance.open;

  // ───────────── layout, font, window ─────────────

  setFlow = (flow: 'scroll' | 'paged'): void => useSettings.getState().setReader({ reader: { flow } });
  /** M. Two pages have only one way to be read, so there is nothing to switch: say so. */
  #toggleFlow(): void {
    const { flow, pagesPerView } = layoutOf(useSettings.getState().settings);
    if (pagesPerView === 1) this.setFlow(flow === 'scroll' ? 'paged' : 'scroll');
    else toast(`${TWO_PAGES_TURN} Choose one page to scroll.`, { id: 'flow', duration: 4000 });
  }
  setPages = (pages: 1 | 2): void => useSettings.getState().setReader({ reader: { pagesPerView: pages } });

  #changeFont(size: number): void {
    useSettings.getState().patchStyle({ font: { size } });
    this.#showSize();
  }
  #showSize(): void {
    const s = this.#state.sizeLabel;
    this.#set({ sizeLabel: { px: useSettings.getState().effectiveStyle.font.size, stamp: s.stamp + 1 } });
  }

  toggleFullscreen = (): void => this.#setFullscreen(!windowState.get()?.fullscreen);
  #setFullscreen(fullscreen: boolean): void {
    void invoke('window_set_fullscreen', { fullscreen }).catch(this.#notify);
  }

  // ───────────── input ─────────────

  #stopMotion(): void {
    this.#auto?.pause();
    this.#scroller?.stop();
    if (this.#renderer?.kind === 'continuous') this.#renderer.cancelScrollAnimation();
  }

  /**
   * Key scopes, one rule (G0, #13): Settings or a menu/dialog/popover owns the keyboard (no reader
   * keys). Otherwise the focused element decides: a control that uses the reading keys itself (text
   * field, slider, select, list, menu, tabs, the TOC tree) leaves only the chrome shortcuts; a plain
   * button or link takes only Space/Enter; anywhere else the reading keys work, whether or not a
   * non-modal panel (Contents, Appearance) is open.
   */
  #scopes = (e: KeyboardEvent): Scope[] => {
    if (this.#suspended || overlays.covering()) return [];
    const owner = keyOwner(e.target);
    if (owner === 'entry' || owner === 'navigation' || (owner === 'activator' && isActivationKey(e)))
      return ['panel'];
    return this.#auto && this.#auto.state !== 'off' ? ['reader.autoscroll', 'reader'] : ['reader'];
  };

  /**
   * G0: a pointer click on a chrome button, link, tab or TOC entry hands keyboard focus back to the
   * text, so the reading keys work without another click. Keyboard activation (click detail 0)
   * keeps focus where the user put it; a value control (field, slider, select) keeps it too; a
   * menu, popover or dialog that opened takes focus itself (it is then covering).
   */
  #pointerFocus = (e: MouseEvent): void => {
    if (e.detail === 0 || this.#suspended || overlays.covering()) return;
    const target = e.target as Element | null;
    const owner = keyOwner(target);
    if (owner !== 'navigation' && owner !== 'activator') return;
    if (!target || this.#host.contains(target)) return;
    // The click opened a field that has the cursor by now (the Search tab, Clear search).
    const focused = document.activeElement;
    if (keyOwner(focused) === 'entry' && !target.contains(focused)) return;
    this.focusText();
  };

  /**
   * Escape: the sidebar if the focus is in it, whatever was opened after it (a note that is being
   * written has its own Escape), else the top panel first, then the match a search left marked, then from a control of the bar
   * or footer back to the text, else leave fullscreen. It never leaves the book.
   */
  #dismiss(): void {
    this.#asked = null;
    if (this.#state.sidebar.open && inSidebar(focused())) return this.closeSidebar(true);
    if (overlays.dismissTop() || this.#search.dismissMark(this.#hitOnPage)) return;
    if (keyOwner(document.activeElement) && !this.#host.contains(document.activeElement)) this.focusText();
    else if (windowState.get()?.fullscreen) this.#setFullscreen(false);
  }

  /** Now, or as soon as the text is there. Whatever panel is asked for meanwhile, and Escape, comes instead. */
  #onceReady(act: () => void): void {
    if (this.#ready) act();
    else this.#asked = act;
  }

  handle = (action: ActionId, phase: 'down' | 'up'): boolean => {
    if (this.#suspended) return false;
    switch (action) {
      case 'search.open':
        if (phase === 'down') this.#onceReady(() => this.openSearch(true));
        return true;
      case 'history.back':
      case 'history.forward':
        if (phase === 'down') this.stepHistory(action === 'history.back' ? 'back' : 'forward');
        return true;
      case 'position.goto':
        if (phase === 'down') this.#onceReady(() => this.setGoto(!this.#state.goto, true));
        return true;
      // Chrome actions (also while opening and with a panel open).
      case 'bookmark.toggle': // the text goes on: marking a place in passing never pauses auto-scroll
        if (phase === 'down') this.toggleBookmark();
        return true;
      case 'book.close':
        if (phase === 'down') this.back();
        return true;
      case 'dismiss':
        if (phase === 'down') this.#dismiss();
        return true;
      case 'toc.toggle':
        if (phase === 'down') this.showSidebar('contents', true, true);
        return true;
      case 'bookmarks.show':
        if (phase === 'down') this.showSidebar('bookmarks', true);
        return true;
      case 'notes.show':
        if (phase === 'down') this.showSidebar('notes', true);
        return true;
      case 'appearance.toggle':
        if (phase === 'down') this.toggleAppearance(true);
        return true;
      case 'chrome.toggle':
        if (phase === 'down') this.#togglePinned();
        return true;
      case 'fullscreen.toggle':
        if (phase === 'down') this.toggleFullscreen();
        return true;
      case 'font.increase':
      case 'font.decrease':
        if (phase === 'down')
          this.#changeFont(useSettings.getState().effectiveStyle.font.size + (action === 'font.increase' ? 1 : -1));
        return true;
      case 'font.reset':
        if (phase === 'down') {
          useSettings.getState().resetStyleKey('font.size');
          this.#showSize();
        }
        return true;
    }
    const renderer = this.#renderer;
    const scroller = this.#scroller;
    if (!this.#ready || !renderer || !scroller) return false;
    if (action.startsWith('autoscroll.')) {
      const auto = this.#auto;
      if (phase === 'up' || !auto) return true;
      if (action !== 'autoscroll.toggle' || !this.stopAuto()) {
        this.#takeOver();
        scroller.stop();
        if (renderer.kind === 'continuous') renderer.cancelScrollAnimation();
        if (action === 'autoscroll.toggle') auto.toggle();
        else if (action === 'autoscroll.pause') auto.togglePause();
        else
          useSettings.getState().patch({
            autoscroll: { speed: auto.adjust(action === 'autoscroll.faster' ? 1 : -1) },
          });
      }
      return true;
    }
    if (phase === 'down') this.#auto?.pause();
    if (phase === 'down' && /^(page|scroll)\./.test(action)) this.#takeOver();
    const held = HELD[action];
    if (held) {
      const [direction, unit] = held;
      if (phase === 'up') scroller.release(direction, unit);
      else {
        if (unit === 'line' && renderer.kind === 'continuous') renderer.cancelScrollAnimation();
        scroller.press(direction, unit);
      }
      return true;
    }
    if (phase === 'up') return true;
    switch (action) {
      case 'annotation.highlight':
        void this.notes.highlight();
        break;
      case 'annotation.note':
        void this.notes.write();
        break;
      case 'layout.toggleFlow':
        this.#toggleFlow();
        break;
      case 'layout.togglePages':
        this.setPages(this.#layout.pagesPerView === 1 ? 2 : 1);
        break;
      case 'chapter.start':
      case 'chapter.end':
        this.#goToChapterEdge(action === 'chapter.start' ? 'start' : 'end');
        break;
      case 'book.start':
        this.#goToEdge(0, 'start');
        break;
      case 'book.end':
        this.#goToEdge(renderer.sectionCount - 1, 'end');
        break;
      default:
        return false;
    }
    return true;
  };

  /** Auto-scroll ends and its controls go. False when it was not on. */
  stopAuto = (): boolean => {
    if (!this.#auto || this.#auto.state === 'off') return false;
    this.#auto.stop();
    return true;
  };

  #autoChanged(state: AutoScrollState): void {
    if (this.#disposed || !this.#auto) return;
    this.#tracker.autoScroll(state === 'running');
    this.#set({ auto: { ...this.#state.auto, state, speed: this.#auto.settings.speed } });
    this.#showAutoPill();
  }

  /**
   * The auto-scroll controls leave the text alone while it runs: they go 1.5 s after the last change
   * or pointer movement. Paused, or with the pointer or focus on them (holdAutoPill), they stay.
   */
  #showAutoPill(): void {
    clearTimeout(this.#pillTimer);
    const { auto } = this.#state;
    const visible = auto.state !== 'off';
    if (!visible) this.#pillHeld = false;
    if (visible !== auto.visible) this.#set({ auto: { ...auto, visible } });
    if (auto.state === 'running' && !this.#pillHeld)
      this.#pillTimer = setTimeout(() => this.#set({ auto: { ...this.#state.auto, visible: false } }), AUTO_PILL_MS);
  }
  holdAutoPill = (held: boolean): void => {
    this.#pillHeld = held;
    this.#showAutoPill();
  };

  // ───────────── stats ─────────────

  /** The text is in front of the reader. A panel beside it, or over a part of it, changes nothing. */
  #inFront = (): boolean =>
    this.#ready &&
    this.#focused &&
    !document.hidden &&
    !this.#bossHidden &&
    !this.#suspended &&
    !overlays.covering();
  #visibility = (): void => this.#tracker.visibility(this.#inFront());

  #tick(): void {
    const stats = useSettings.getState().settings.stats;
    this.#tracker.configure(stats.enabled, stats.idleTimeoutSec * 1000);
    this.#visibility();
    this.#tracker.tick();
    void this.#tracker.flushPending().catch(() => undefined);
    const { position, spans, reading } = this.#state;
    const estimates =
      stats.enabled && this.#sectionChars
        ? timeLeft({
            charsPerMin: this.#tracker.speed,
            position,
            sectionChars: this.#sectionChars,
            spans,
            reading,
          })
        : NO_TIME_LEFT;
    if (!sameEstimates(estimates, this.#state.estimates)) this.#set({ estimates });
  }

  // ───────────── listeners ─────────────

  #listen(): void {
    const host = this.#host;
    // The key router first: a key it handles is defaultPrevented for the listeners below.
    this.#stops.push(
      installKeyRouter(window, {
        bindings: () => useSettings.getState().settings.keybindings,
        scopes: this.#scopes,
        handle: this.handle,
        stop: () => {
          this.#scroller?.stop();
          if (this.#renderer?.kind === 'continuous') this.#renderer.cancelScrollAnimation();
        },
      }),
    );

    const on = <T extends EventTarget>(target: T, type: string, fn: EventListener, opts?: AddEventListenerOptions | boolean) => {
      target.addEventListener(type, fn, opts);
      this.#stops.push(() => target.removeEventListener(type, fn, opts));
    };
    // Reading activity and visibility (#3: one list, every listener removed on dispose).
    const activity = () => {
      this.#visibility();
      this.#tracker.activity();
    };
    for (const name of ACTIVITY_EVENTS) on(window, name, activity, true);
    on(host, 'reader-manual-input', activity);
    on(host, 'reader-pointer-activity', activity);
    on(window, 'blur', () => {
      this.#focused = false;
      this.#visibility();
      void this.#tracker.flush().catch(() => undefined);
      if (!document.hasFocus() && useSettings.getState().settings.autoscroll.pauseOnBlur) this.#auto?.pause();
    });
    on(window, 'focus', () => {
      this.#focused = true;
      this.#visibility();
    });
    on(document, 'visibilitychange', () => {
      this.#visibility();
      if (!document.hidden) return;
      this.#auto?.pause();
      void this.#tracker.flush().catch(() => undefined);
    });
    const timer = setInterval(() => {
      this.#tick();
      if (this.#inFront()) this.#history.stayed(TICK_MS);
    }, TICK_MS);
    this.#stops.push(() => clearInterval(timer));
    // Manual input pauses auto-scroll. Within a panel beside the text (Tab, the wheel over a list)
    // it does not move the reader.
    const inPanel = ({ target }: Event) => target instanceof Element && !!target.closest('aside');
    const manual = (e: Event) => {
      this.#auto?.pause();
      if (!inPanel(e)) this.#takeOver();
    };
    on(host, 'reader-manual-input', manual);
    on(host, 'pointerdown', manual);
    on(host, 'touchstart', manual);
    // F3 has no action of its own: in the field and here it only repeats Enter. What the reader has
    // given the key to do comes first (the router), and so does whatever covers the text.
    on(window, 'keydown', ((e: KeyboardEvent) => {
      if (e.key !== 'F3' || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
      if (!this.#ready || this.#suspended || overlays.covering() || !this.#state.search?.getState().count) return;
      e.preventDefault();
      this.stepSearch(e.shiftKey ? -1 : 1);
    }) as EventListener);
    on(window, 'keydown', ((e: KeyboardEvent) => {
      // Pressing a focused button is that button's business (the auto-scroll controls are buttons).
      if (isActivationKey(e) && keyOwner(e.target) === 'activator') return;
      if (!e.defaultPrevented && !e.isComposing && !['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) manual(e);
    }) as EventListener);
    // Anything opening on top (menu, dialog, panel) pauses auto-scroll (AS-04.1); the stats clock
    // stops only while something covers the text.
    let open = overlays.snapshot().length;
    this.#stops.push(
      overlays.subscribe(() => {
        const now = overlays.snapshot().length;
        if (now > open) this.#auto?.pause();
        open = now;
        this.#visibility();
      }),
    );
    on(window, 'click', this.#pointerFocus as EventListener);
    on(host, 'scroll', this.#scheduleMarks, true);
    this.#listenToPointer(on);
    on(
      window,
      'wheel',
      ((e: WheelEvent) => {
        if (this.#suspended) return;
        this.#stopMotion();
        if (!inPanel(e)) this.#takeOver();
        if (e.ctrlKey && e.deltaY) {
          e.preventDefault();
          this.#changeFont(useSettings.getState().effectiveStyle.font.size + (e.deltaY < 0 ? 1 : -1));
        }
      }) as EventListener,
      { passive: false },
    );
    const motionChanged = () => {
      this.#scroller?.setReducedMotion(this.#motionQuery.matches);
      this.#auto?.setReducedMotion(this.#motionQuery.matches);
      if (this.#renderer?.kind === 'continuous') this.#renderer.cancelScrollAnimation();
    };
    this.#motionQuery.addEventListener('change', motionChanged);
    this.#stops.push(() => this.#motionQuery.removeEventListener('change', motionChanged));
    this.#stops.push(
      subscribeReadingPause(() => {
        this.#tracker.visibility(false);
        void this.#tracker.flush().catch(() => undefined);
        this.#stopMotion();
      }),
    );
    const keep = (stop: Promise<() => void>) =>
      void stop
        .then((un) => (this.#disposed ? un() : this.#stops.push(un)))
        .catch(this.#notify);
    keep(
      listen('boss://hidden', () => {
        this.#bossHidden = true;
        this.#visibility();
        pauseReading();
        void this.save().catch(this.#notify);
      }),
    );
    keep(
      listen('boss://shown', () => {
        this.#bossHidden = false;
        this.#focused = true;
        this.#visibility();
      }),
    );
    this.#stops.push(useSettings.subscribe((next, previous) => this.#settingsChanged(next, previous)));
  }

  /** What the mouse does over the text, in the app's own document and inside the book's frames. */
  #listenToPointer(
    on: <T extends EventTarget>(target: T, type: string, fn: EventListener, opts?: AddEventListenerOptions | boolean) => void,
  ): void {
    // The side buttons go back and forward through jumps, as in a browser (and never through the
    // WebView's own history).
    const side = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (e.type === 'mouseup' && !this.#suspended && !overlays.covering()) this.stepHistory(e.button === 3 ? 'back' : 'forward');
    };
    for (const type of ['mousedown', 'mouseup']) on(window, type, side as EventListener);
    this.#stops.push(
      watchPointer(this.#host, () => this.#showAutoPill()),
      watchFrames(this.#host, (doc) => {
        doc.addEventListener('mousedown', side);
        doc.addEventListener('mouseup', side);
        return () => {
          doc.removeEventListener('mousedown', side);
          doc.removeEventListener('mouseup', side);
        };
      }),
    );
  }

  #settingsChanged(
    next: ReturnType<typeof useSettings.getState>,
    previous: ReturnType<typeof useSettings.getState>,
  ): void {
    if (this.#disposed) return;
    const s = next.settings;
    if (this.book.format === 'txt' && JSON.stringify(s.txt) !== JSON.stringify(previous.settings.txt)) {
      this.#txtRevision++;
      this.#applyTxtIfDirty();
    }
    if (chooseRenderer(layoutOf(s)) !== chooseRenderer(this.#layout))
      void this.#queue.run(() => this.#applyLayout()).catch(this.#notify);
    else if (
      JSON.stringify(next.effectiveStyle) !== JSON.stringify(previous.effectiveStyle) ||
      s.epub.styleOverride !== previous.settings.epub.styleOverride
    ) {
      this.#applyStyle();
      this.#search.paint(); // the accent marks the matches
      this.notes.paint();
    }
    const renderer = this.#renderer;
    if (!this.#ready || !renderer) return; // a mount reads the latest values itself
    if (this.#auto) this.#auto.settings = s.autoscroll;
    if (s.layout.minSpreadWidthPx !== previous.settings.layout.minSpreadWidthPx)
      renderer.setMinSpreadWidth(s.layout.minSpreadWidthPx);
    if (JSON.stringify(s.scroll) !== JSON.stringify(previous.settings.scroll)) {
      if (this.#scroller) this.#scroller.settings = s.scroll;
      if (renderer.kind === 'continuous') renderer.setPageOverlapLines(s.scroll.pageOverlapLines);
    }
  }
}

