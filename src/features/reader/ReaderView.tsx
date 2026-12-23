import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from 'react';
import type { BookOpenResult, BookRecord } from '@contract/types';
import { ALargeSmall, Bookmark, Search } from 'lucide-react';
import { useSettings } from '../../state/settingsStore';
import { TxtSettingsDialogs } from '../txt/TxtSettingsDialogs';
import { prepareTxtPreferences } from '../txt/txtSettings';
import { AutoScrollPill } from '../autoscroll/AutoScrollPill';
import { BookmarkMark } from '../toc/BookmarkMark';
import { AppearancePanel } from '../appearance/AppearancePanel';
import { TocSidebar } from '../toc/TocSidebar';
import { bookPercent } from '../toc/bookPercent';
import type { SurfacePress } from '../../engine/input/pressArbiter';
import { chooseRenderer } from '../../engine/renderers/createRenderer';
import { sidebarModeFor } from '../toc/sidebarMode';
import { panelModeFor } from '../appearance/panelMode';
import { IconButton } from '../../ui/IconButton';
import { ArrowLeftIcon } from '../../ui/icons';
import { useWindowState } from '../../ui/useWindowState';
import { SizeLabel } from '../../ui/SizeLabel';
import { useShortcuts } from '../../ui/useShortcut';
import type { MenuEntry } from '../../ui/Menu';
import { ReaderChrome } from './ReaderChrome';
import { ReaderTitle } from './ReaderChrome.title';
import { ReaderFooter } from './ReaderFooter';
import { bookmarkRows } from './bookmarkRows';
import { footerReadout } from './footerReadout';
import { ArrivalTick } from './ArrivalTick';
import { EndOfBook } from './EndOfBook';
import { JumpPill } from './JumpPill';
import { FailedStatus, OpeningStatus } from './ReaderStatus';
import { NotesLayer } from './NotesLayer';
import { NotesTab } from './NotesTab';
import { SearchTab } from './SearchTab';
import { ReferencePanel } from '../passages/ReferencePanel';
import { ReferenceButton } from '../passages/ReferenceButton';
import { useBookParts } from './useBookParts';
import { useGoToPlaces } from './goto/useGoToPlaces';
import { useSlow } from './useSlow';
import chromeStyles from './ReaderChrome.module.css';
import { chapterTicks } from './session/places';
import { NO_TIME_LEFT } from './session/timeLeft';
import { ReaderSession, type ReaderSessionCallbacks, type ReaderState } from './session/ReaderSession';

interface Props {
  book: BookRecord;
  openedData?: BookOpenResult;
  onBack(): void;
  onQuit(): void;
  onSettings?(): void;
  suspended?: boolean;
  saveRef: RefObject<(() => Promise<void>) | null>;
}
/** RS-10.1 / NAV-02.1: open panels push the text column where it stays wide enough to read. */
export function shiftStyle(winW: number, sidebarPush: boolean, panelOpen: boolean): CSSProperties | undefined {
  const left = sidebarPush ? 'var(--sidebar-width)' : '0px';
  const right = panelOpen && panelModeFor(winW) === 'push' ? 'var(--panel-width)' : '0px';
  if (left === '0px' && right === '0px') return undefined;
  return { marginLeft: left, width: `calc(100% - ${left} - ${right})` };
}

const noSubscribe = () => () => undefined;
const NO_TICKS: readonly number[] = [];
/** Chapter marks closer together than this blur into one another. */
const TICK_ROOM_PX = 8;
/** What the way back needs of a page's bottom margin (.marginDock). */
const MARGIN_PILL_PX = 28;

/**
 * One ReaderSession per mounted book (created in the effect, so StrictMode's remount gets a fresh
 * one). A new `attempt` opens the book again after a failure.
 */
function useReaderSession(
  book: BookRecord,
  host: RefObject<HTMLDivElement | null>,
  onBack: () => void,
  suspended: boolean,
  saveRef: RefObject<(() => Promise<void>) | null>,
  openedData: BookOpenResult | undefined,
  attempt: number,
  onSection: RefObject<ReaderSessionCallbacks['onSection']>,
): [ReaderSession | null, ReaderState | null] {
  const [session, setSession] = useState<ReaderSession | null>(null);
  const backRef = useRef(onBack);
  useEffect(() => {
    backRef.current = onBack;
  });
  useEffect(() => {
    const s = new ReaderSession(book, host.current!, {
      onBack: () => backRef.current(),
      onSection: (event, source) => onSection.current?.(event, source),
    }, openedData);
    s.start();
    setSession(s);
    // Quitting and the tray leave the book as well: bounded, and never held up by a failed write.
    saveRef.current = s.leave;
    return () => {
      if (saveRef.current === s.leave) saveRef.current = null;
      s.dispose();
    };
  }, [book, host, saveRef, openedData, attempt, onSection]);
  useEffect(() => session?.setSuspended(suspended), [session, suspended]);
  const state = useSyncExternalStore(session?.subscribe ?? noSubscribe, () => session?.getState() ?? null);
  return [session, state];
}

export function ReaderView({ book, openedData, onBack, onQuit, saveRef, onSettings, suspended = false }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const onSection = useRef<ReaderSessionCallbacks['onSection']>(undefined);
  const [session, state] = useReaderSession(book, host, onBack, suspended, saveRef, openedData, attempt, onSection);
  const focusHome = useCallback(() => host.current, []);
  const parts = useBookParts(session, state?.bookmarked ?? false, focusHome);
  useEffect(() => {
    onSection.current = parts.attach;
  }, [parts.attach]);
  const chromeDelay = useSettings((s) => s.settings.chrome.autoHideDelayMs);
  const footerProgress = useSettings((s) => s.settings.chrome.footerProgress);
  const cursorDelay = useSettings((s) => s.settings.cursor.autoHideDelayMs);
  const flowSetting = useSettings((s) => s.settings.reader.flow);
  const pagesSetting = useSettings((s) => s.settings.reader.pagesPerView);
  const marginY = useSettings((s) => s.effectiveStyle.layout.marginY);
  const colors = useSettings((s) => s.effectiveStyle.colors);
  /** The name of the saved theme being edited: the edit goes on while the panel is closed. */
  const editing = useSettings((s) => s.edit && s.presetsList.find((p) => p.id === s.edit?.id)?.name);
  const theme = useMemo(
    () => ({ background: colors.background, text: colors.text, accent: colors.accent }),
    [colors.background, colors.text, colors.accent],
  );
  const [txtMode, setTxtMode] = useState<'encoding' | 'chapters' | null>(null);
  const sc = useShortcuts();
  const windowState = useWindowState();
  const [winW, setWinW] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWinW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useEffect(() => {
    const mount = host.current;
    if (!mount) return;
    let timer: ReturnType<typeof setTimeout>;
    const cursor = (hidden: boolean) => {
      mount.style.cursor = hidden ? 'none' : '';
      mount.querySelectorAll('iframe').forEach((frame) => {
        const doc = frame.contentDocument;
        if (!doc?.head) return;
        doc.getElementById('er-idle-cursor')?.remove();
        if (hidden) {
          const style = doc.createElement('style');
          style.id = 'er-idle-cursor';
          style.textContent = '* { cursor: none !important; }';
          doc.head.append(style);
        }
      });
    };
    const reveal = () => {
      clearTimeout(timer);
      cursor(false);
      if (cursorDelay && !suspended) timer = setTimeout(() => cursor(true), cursorDelay);
    };
    mount.addEventListener('reader-pointer-activity', reveal);
    mount.addEventListener('load', reveal, true);
    window.addEventListener('pointermove', reveal);
    window.addEventListener('keydown', reveal);
    reveal();
    return () => {
      clearTimeout(timer);
      cursor(false);
      mount.removeEventListener('reader-pointer-activity', reveal);
      mount.removeEventListener('load', reveal, true);
      window.removeEventListener('pointermove', reveal);
      window.removeEventListener('keydown', reveal);
    };
  }, [cursorDelay, suspended]);

  // Chrome props are memoised so a position or stats update does not rebuild the bar (#1).
  const fullscreen = windowState?.fullscreen ?? false;
  const effectivePages = state?.effectivePages ?? 1;
  const layout = useMemo(
    () =>
      session
        ? {
            pagesPerView: pagesSetting === 2 ? (2 as const) : (1 as const),
            onPagesPerViewChange: session.setPages,
            flow: flowSetting,
            onFlowChange: session.setFlow,
            effectivePagesPerView: effectivePages,
          }
        : undefined,
    [session, pagesSetting, flowSetting, effectivePages],
  );
  const pinned = state?.pinned ?? false;
  const autoActive = !!state && state.auto.state !== 'off';
  const ready = state?.ready ?? false;
  const bookmarked = state?.bookmarked ?? false;
  const canGoBack = state?.history.back ?? null;
  const canGoForward = state?.history.forward ?? null;
  const commands = useMemo<MenuEntry[]>(
    () =>
      session
        ? [
            ...(book.format === 'txt'
              ? [
                  { label: 'Text encoding…', onSelect: () => setTxtMode('encoding') },
                  { label: 'Chapter detection…', onSelect: () => setTxtMode('chapters') },
                ]
              : []),
            { label: 'Settings', shortcut: sc('settings.open'), onSelect: () => onSettings?.() },
            { label: 'Appearance', shortcut: sc('appearance.toggle'), onSelect: () => session.panels.toggleAppearance(false) },
            { label: 'Contents', shortcut: sc('toc.toggle'), onSelect: () => session.panels.show('contents', false, true) },
            { label: 'Bookmarks', shortcut: sc('bookmarks.show'), onSelect: () => session.panels.show('bookmarks', false, true) },
            { label: 'Highlights and notes', shortcut: sc('notes.show'), onSelect: () => session.panels.show('notes', false, true) },
            { label: 'Search in book', shortcut: sc('search.open'), onSelect: () => session.panels.openSearch(false) },
            { label: bookmarked ? 'Remove bookmark' : 'Add bookmark', shortcut: sc('bookmark.toggle'), onSelect: session.toggleBookmark },
            { label: 'Go to…', shortcut: sc('position.goto'), onSelect: () => session.panels.setGoto(true) },
            ...(canGoBack !== null
              ? [{ label: `Back to ${bookPercent(canGoBack)}`, shortcut: sc('history.back'), onSelect: () => session.stepHistory('back') }]
              : []),
            ...(canGoForward !== null
              ? [{ label: `Forward to ${bookPercent(canGoForward)}`, shortcut: sc('history.forward'), onSelect: () => session.stepHistory('forward') }]
              : []),
            { type: 'separator' as const },
            // Two pages have one way to be read; the Layout popover says so.
            ...(pagesSetting === 2
              ? []
              : [
                  {
                    label: flowSetting === 'scroll' ? 'Paged' : 'Scroll',
                    shortcut: sc('layout.toggleFlow'),
                    onSelect: () => session.setFlow(flowSetting === 'scroll' ? 'paged' : 'scroll'),
                  },
                ]),
            {
              label: pagesSetting === 2 ? 'One page' : 'Two pages',
              shortcut: sc('layout.togglePages'),
              onSelect: () => session.setPages(pagesSetting === 2 ? 1 : 2),
            },
            {
              label: fullscreen ? 'Exit full screen' : 'Full screen',
              shortcut: sc('fullscreen.toggle'),
              onSelect: session.toggleFullscreen,
            },
            { label: pinned ? 'Auto-hide toolbar' : 'Keep toolbar visible', shortcut: sc('chrome.toggle'), onSelect: () => session.handle('chrome.toggle', 'down') },
            { label: autoActive ? 'Stop auto-scroll' : 'Start auto-scroll', shortcut: sc('autoscroll.toggle'), onSelect: () => session.handle('autoscroll.toggle', 'down') },
            { type: 'separator' },
            { label: 'Back to library', shortcut: sc('book.close'), onSelect: session.back },
          ]
        : [],
    [session, book.format, sc, onSettings, flowSetting, pagesSetting, fullscreen, pinned, autoActive, bookmarked, canGoBack, canGoForward],
  );
  const bookmarks = state?.bookmarks;
  const toc = state?.toc;
  const spans = state?.spans;
  const labels = state?.labels;
  const bookmarkList = useMemo(
    // Every one of these can change what chapterOf answers.
    () => (session && toc && spans && labels ? bookmarkRows(bookmarks ?? [], session.chapterOf) : []),
    [session, bookmarks, toc, spans, labels],
  );
  const sidebarOpen = state?.sidebar.open ?? false;
  const sidebarTab = state?.sidebar.tab;
  const searchOpen = sidebarOpen && sidebarTab === 'search';
  const search = state?.search ?? null;
  const searchField = state?.sidebar.field ?? 0;
  const searchTab = useMemo(
    () =>
      session && search ? (
        <SearchTab session={session} search={search} focusStamp={searchField} />
      ) : null,
    [session, search, searchField],
  );
  const notesTab = useMemo(() => (session ? <NotesTab session={session} /> : null), [session]);
  const appearanceOpen = state?.appearance.open ?? false;
  const sidebarToggle = useMemo(
    () => (session ? { open: sidebarOpen, other: sidebarTab !== 'contents', onToggle: session.panels.toggle } : undefined),
    [session, sidebarOpen, sidebarTab],
  );
  const bookTitle = state?.title ?? book.title;
  const chapter = state?.chapter ?? undefined;
  const title = useMemo(() => <ReaderTitle book={bookTitle} chapter={chapter} />, [bookTitle, chapter]);
  const actions = useMemo(
    () => (
      <>
        {session && <ReferenceButton session={session} />}
        <IconButton
          label="Search in book"
          action="search.open"
          disabled={!ready}
          aria-pressed={searchOpen}
          data-in-more=""
          onClick={() => session?.panels.toggleSearch()}
        >
          <Search size={20} strokeWidth={1.5} aria-hidden />
        </IconButton>
        <IconButton
          label={bookmarked ? 'Remove bookmark' : 'Add bookmark'}
          action="bookmark.toggle"
          disabled={!ready}
          data-bookmarked={bookmarked}
          onClick={() => session?.toggleBookmark()}
        >
          <Bookmark
            size={20}
            strokeWidth={1.5}
            aria-hidden
            className={bookmarked ? chromeStyles.bookmarked : undefined}
          />
        </IconButton>
        <IconButton
          label={editing ? `Appearance: editing “${editing}”` : 'Appearance'}
          action="appearance.toggle"
          data-in-use={editing ? '' : undefined}
          data-in-more=""
          onClick={() => session?.panels.toggleAppearance(false)}
        >
          <ALargeSmall size={20} strokeWidth={1.5} aria-hidden />
        </IconButton>
      </>
    ),
    [session, ready, bookmarked, searchOpen, editing],
  );
  const leading = useMemo(
    () => (
      <IconButton label="Back" action="book.close" onClick={() => session?.back()}>
        <ArrowLeftIcon />
      </IconButton>
    ),
    [session],
  );

  const position = state?.position ?? null;
  // Stable chrome callbacks and footer, so a position or stats update does not rebuild the bar (#1).
  // The press that closes something clears what was selected, too: a finger may still be holding it.
  const onPressUsed = useCallback(
    ({ button, touch, consumed }: SurfacePress) => {
      if (button === 0 && !(touch && consumed === 'click')) session?.notes.deselect();
    },
    [session],
  );
  const estimates = state?.estimates;
  const progress = position?.progress;
  const ticks = useMemo(() => (spans ? chapterTicks(spans, TICK_ROOM_PX / winW) : NO_TICKS), [spans, winW]);
  const gotoOpen = state?.goto ?? false;
  const places = useGoToPlaces(session, state, bookmarkList);
  const footer = useMemo(
    () =>
      session && places && ready && progress !== undefined ? (
        <ReaderFooter
          chapter={chapter ?? null}
          progress={progress}
          ticks={ticks}
          timeLeft={estimates ?? NO_TIME_LEFT}
          chapterAt={session.chapterAtProgress}
          onSeek={session.goToProgress}
          goto={{ open: gotoOpen, onOpenChange: session.panels.setGoto, places, focusHome: session.panels.gotoHome }}
          focusHome={focusHome}
          onEnd={session.showEnd}
        />
      ) : undefined,
    [session, ready, estimates, chapter, progress, ticks, gotoOpen, places, focusHome],
  );
  const failed = state?.fatal ?? null;
  const opening = useSlow(!ready && !failed);
  // Saved percent and section label remain visible while a cold cache is measured.
  const readout = !state ? null : footerReadout(footerProgress, state.ordinal, position?.progress)
    ?? (state.measuring && footerProgress !== 'off' ? 'Preparing chapters…' : null);
  const sidebarMode = sidebarModeFor(winW, searchOpen && !appearanceOpen);
  const turning = chooseRenderer({ flow: flowSetting, pagesPerView: pagesSetting === 2 ? 2 : 1 }) !== 'flow';
  const jumpPill = session && state?.history.offer && state.history.back !== null && (
    <JumpPill
      to={state.history.back}
      chapter={session.backChapter()}
      onBack={() => session.stepHistory('back')}
      onDismiss={session.dismissBackOffer}
      focusHome={focusHome}
      compact={turning}
      brief={turning && marginY < MARGIN_PILL_PX}
    />
  );
  const mountShift = shiftStyle(winW, sidebarOpen && sidebarMode === 'push', appearanceOpen);
  return (
    <ReaderChrome
      autoHideDelayMs={chromeDelay}
      title={title}
      theme={theme}
      pinned={pinned}
      focusHome={focusHome}
      onPressUsed={onPressUsed}
      menuOpen={appearanceOpen || sidebarOpen || txtMode !== null || gotoOpen || opening || !!failed || parts.covers}
      sidebar={sidebarToggle}
      actions={actions}
      layout={layout}
      commands={commands}
      onClose={onQuit}
      leading={leading}
      readout={readout}
      footer={footer}
    >
      <div ref={host} className="reader-mount" data-reading-surface="" tabIndex={-1} style={mountShift} />
      <SizeLabel px={state?.sizeLabel.px ?? null} stamp={state?.sizeLabel.stamp ?? 0} />
      {state &&
        !suspended &&
        !sidebarOpen &&
        !appearanceOpen &&
        !txtMode &&
        <div data-bookmark-marks="" style={{ '--accent': 'var(--page-accent)' } as CSSProperties}>
          {state.marks.map((mark) => (
            <div key={mark.id} style={{ position: 'absolute', left: mark.left, top: mark.top }}>
              <BookmarkMark onClick={() => session?.deleteBookmark(mark.id)} />
            </div>
          ))}
        </div>}
      {state?.cue && !suspended && <ArrivalTick cue={state.cue} shift={mountShift} />}
      {session && state && ready && (
        <div className={chromeStyles.dock} style={mountShift} data-over-text="">
          {!turning && jumpPill}
          {state.auto.visible && (
            <AutoScrollPill
              paused={state.auto.state === 'paused'}
              speedLabel={state.auto.speed.toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' px/s'}
              onAction={(action) => session.handle(action, 'down')}
              onHold={session.holdAutoPill}
              focusHome={focusHome}
            />
          )}
        </div>
      )}
      {ready && turning && jumpPill && <div className={chromeStyles.marginDock} data-over-text="">{jumpPill}</div>}
      {session && state && (
        <TocSidebar
          open={sidebarOpen}
          mode={sidebarMode}
          animate={state.sidebar.animate}
          focusStamp={state.sidebar.focus}
          tab={state.sidebar.tab}
          onTabChange={session.panels.setTab}
          search={searchTab}
          notes={notesTab}
          toc={state.toc}
          spans={state.spans}
          reading={state.reading}
          readKeys={state.readKeys}
          onNavigate={session.navigateHref}
          bookmarks={bookmarkList}
          onBookmarkOpen={session.openBookmark}
          onBookmarkDelete={session.deleteBookmark}
        />
      )}
      {txtMode && session && (
        <TxtSettingsDialogs
          target={{ bookId: book.id, mode: txtMode }}
          onClose={() => setTxtMode(null)}
          onApply={async (patch) => {
            if (!failed) return session.applyTxtPrefs(patch);
            // Nothing is open to re-split: store the choice, then open the book with it.
            await prepareTxtPreferences(book.id, patch);
            setAttempt((n) => n + 1);
          }}
        />
      )}
      <AppearancePanel
        open={appearanceOpen}
        instant={state?.appearance.byKey ?? false}
        onClose={() => session?.panels.closeAppearance()}
      />
      {session && ready && !failed && (
        <NotesLayer session={session} host={host} openMenu={parts.openMenu} focusHome={focusHome} />
      )}
      {session && ready && !failed && (
        <ReferencePanel session={session} host={host} pages={effectivePages} position={position} focusHome={focusHome} />
      )}
      {parts.element}
      {state?.end && session && (
        <EndOfBook
          book={book}
          title={bookTitle}
          readMs={state.end.readMs}
          onClose={session.closeEnd}
          onReadAgain={session.readAgain}
          onLibrary={session.back}
        />
      )}
      {opening && <OpeningStatus title={bookTitle} onBack={() => session?.back()} focusHome={focusHome} />}
      {failed && (
        <FailedStatus
          message={failed.message}
          onBack={() => session?.back()}
          onRetry={() => setAttempt((n) => n + 1)}
          onEncoding={failed.code === 'TXT_DECODE_FAILED' ? () => setTxtMode('encoding') : undefined}
        />
      )}
    </ReaderChrome>
  );
}
