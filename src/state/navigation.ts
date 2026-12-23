import { useEffect, useRef, type RefObject } from 'react';
import { create } from 'zustand';
import { commitDraft, installKeyRouter } from '../engine/input/keyRouter';
import { pauseReading } from '../engine/input/pauseBus';
import type { NoteFilter } from '../features/notes/noteText';
import type { BookOrder } from '../features/stats/booksOrder';
import { useLibrary } from './libraryStore';
import { overlays } from './overlayStore';
import { useSettings } from './settingsStore';

/**
 * Where the reader is, and what Back means there. Three layers, each optional over the one before:
 * a screen (the library, or Notes or Stats, which are entered from it), the open book
 * (`useLibrary.opened`), and Settings. Back takes the top one away, so it always leads to where the
 * reader came from. Every arrow, key and mouse button that means Back or Escape ends here; only an
 * open book has its own (ReaderSession), and it leaves through `closeBook`.
 */
export type Screen =
  | { kind: 'library' }
  /** Of one book, or of all (null). `kept`: how it was when a book was opened from it. */
  | { kind: 'notes'; bookId: string | null; kept?: NotesPlace }
  | { kind: 'stats'; kept?: StatsPlace };
export interface NotesPlace {
  scope: string | null;
  filter: NoteFilter;
  /** The passage that was opened. */
  row: string;
  top: number;
}
export interface StatsPlace {
  order: BookOrder;
  bookId: string;
  top: number;
}

const LIBRARY: Screen = { kind: 'library' };
export const useNavigation = create<{ screen: Screen; settings: boolean }>(() => ({
  screen: LIBRARY,
  settings: false,
}));

/** What the screen in front does itself with the keys that every screen has. */
export interface ScreenKeys {
  /** Escape: the next thing on the screen that it takes back; false when there is none. */
  escape?(): boolean;
  /** Ctrl+F. */
  search?(): void;
  /** Asked before the screen is left by Back: false when something has to be answered first. */
  leave?(): boolean;
}
let front: RefObject<ScreenKeys> | null = null;
export function useScreenKeys(keys: ScreenKeys): void {
  const latest = useRef(keys);
  useEffect(() => {
    latest.current = keys;
  });
  useEffect(() => {
    front = latest;
    return () => {
      if (front === latest) front = null;
    };
  }, []);
}

type Place = Screen['kind'] | 'book' | 'settings';
const under = (): Place => (useLibrary.getState().opened ? 'book' : useNavigation.getState().screen.kind);
export const here = (): Place => (useNavigation.getState().settings ? 'settings' : under());

/**
 * The one way from place to place. What is typed in a field counts, whatever the reader leaves it
 * with, and a book that is still being opened is not wanted any more.
 */
const go = (to: Partial<{ screen: Screen; settings: boolean }>) => {
  commitDraft(document.activeElement);
  useLibrary.getState().cancelOpen();
  useNavigation.setState(to);
};

export const openScreen = (screen: Screen): void => go({ screen });
export function openSettings(): void {
  pauseReading();
  go({ settings: true });
}

/**
 * Opens a book over the screen the reader is on, at a highlight if one is given. Whatever they open
 * while they wait for it (a dialog, a menu, a note) or go to, is what they want instead.
 */
export async function openBook(bookId: string, noteId: string | null = null): Promise<boolean> {
  let known = overlays.snapshot().map((o) => o.id);
  const stop = overlays.subscribe(() => {
    const now = overlays.snapshot().map((o) => o.id);
    if (now.some((id) => !known.includes(id))) useLibrary.getState().cancelOpen();
    known = now;
  });
  commitDraft(document.activeElement); // it may be in the book that this one takes the place of
  return useLibrary.getState().open(bookId, noteId).finally(stop);
}
/** The same, with how the screen is now: Back brings it like that. */
export function openBookFrom(screen: Screen, bookId: string, noteId?: string): void {
  useNavigation.setState({ screen });
  void openBook(bookId, noteId);
}
/** The book has saved what it has to save. */
export function closeBook(): void {
  go({});
  useLibrary.getState().close();
}

/** One step back. False in the library, where there is none, and in a book: it leaves by itself. */
export function back(): boolean {
  const at = here();
  if (at === 'settings') go({ settings: false });
  else if (at === 'library' || at === 'book') return false;
  else if (front?.current.leave?.() !== false) go({ screen: LIBRARY });
  return true;
}
/** To the library from any screen but a book. False when a screen has to be answered first. */
export function toLibrary(): boolean {
  if (here() === 'settings') back();
  if (here() !== 'library') back();
  return here() === 'library';
}
/** To the library or a book when that is asked for outside Folio's window: nothing is left behind. */
export const leaveScreens = (): void => go({ screen: LIBRARY, settings: false });

/** Escape outside a book, one thing per press; full screen comes last (useFullscreenKeys). */
function escape(): boolean {
  if (useLibrary.getState().cancelOpen()) return true;
  const top = overlays.top();
  if (top && top.kind !== 'screen') return overlays.dismissTop();
  if (here() !== 'settings' && front?.current.escape?.()) return true;
  return back();
}

const NAMES: Record<Place, string> = {
  library: 'library',
  notes: 'highlights and notes',
  stats: 'reading stats',
  book: 'the book',
  settings: 'settings',
};
/** The name of the Back arrow of the place in front. */
export function useBackLabel(): string {
  const { screen, settings } = useNavigation();
  const reading = useLibrary((s) => s.opened !== null);
  const to = settings ? (reading ? 'book' : screen.kind) : reading ? screen.kind : 'library';
  return `Back to ${NAMES[to]}`;
}

/** The keys and mouse buttons that work on every screen. Once, for the whole app. */
export function useNavigationKeys(quit: () => void): void {
  useEffect(() => {
    const modal = () => overlays.top()?.kind === 'modal'; // it owns the keyboard
    const stop = installKeyRouter(window, {
      scopes: () => (here() === 'book' ? ['app'] : ['panel', 'library', 'app']),
      bindings: () => useSettings.getState().settings.keybindings,
      handle: (action, phase) => {
        if (phase === 'up') return true;
        switch (action) {
          case 'dismiss':
            return escape();
          case 'book.close':
          case 'history.back':
            if (!modal()) back();
            return true; // never the browser's own way back
          case 'library.search':
            if (modal() || here() === 'settings' || !front?.current.search) return false;
            front.current.search();
            return true;
          case 'settings.open':
            if (modal()) return true;
            if (here() === 'settings') back();
            else openSettings();
            return true;
          case 'app.quit':
            quit();
            return true;
          default:
            return false;
        }
      },
    });
    // The side buttons of the mouse: Back as above, and never through the WebView's own history. In
    // a book they go through its places (ReaderSession).
    const side = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (here() === 'book') return;
      e.stopImmediatePropagation(); // Settings goes, and the book under it must not go back as well
      if (e.type === 'mouseup' && e.button === 3 && !modal()) back();
    };
    window.addEventListener('mousedown', side);
    window.addEventListener('mouseup', side);
    return () => {
      stop();
      window.removeEventListener('mousedown', side);
      window.removeEventListener('mouseup', side);
    };
  }, [quit]);
}
