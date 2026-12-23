import { useEffect, useRef, type RefObject } from 'react';
import { create } from 'zustand';
import { actionsOf, eventChord, inScope } from '../engine/input/keymap';
import { commitDraft, installKeyRouter } from '../engine/input/keyRouter';
import { pauseReading } from '../engine/input/pauseBus';
import type { NoteFilter } from '../features/notes/noteText';
import type { BookOrder } from '../features/stats/booksOrder';
import { isFullscreen, setFullscreen } from '../ui/fullscreen';
import { windowState } from '../ui/useWindowState';
import { useLibrary } from './libraryStore';
import { overlays } from './overlayStore';
import { useSettings } from './settingsStore';

/**
 * Where the reader is, and what Back means there. Three layers, each optional over the one before:
 * a screen (the library, or Notes or Stats, which are entered from it), the open book
 * (`useLibrary.opened`), and Settings. Back takes the top one away, so it always leads to where the
 * reader came from. Every arrow, key and mouse button that means Back or Escape ends here. An open book
 * is left by its own `back` (ReaderSession), which saves first and ends in `closeBook`.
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
  /** The side buttons of the mouse, on a screen that has places of its own to go through. */
  step?(way: 'back' | 'forward'): void;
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
  overlays.cover(useNavigation.getState().settings);
};

/**
 * A dialog is answered first. The tray and Explorer ask for a place without knowing of it: the native
 * side brings the window up, and the reader finds the dialog in front, with what they typed in it.
 */
export const canLeave = (): boolean => !overlays.asking();

export const openScreen = (screen: Screen): void => go({ screen });
export function openSettings(): void {
  if (!canLeave()) return;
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

/** Escape, one thing per press. A book has its own order for what is open on it (ReaderSession). */
function escape(): boolean {
  if (useLibrary.getState().cancelOpen()) return true;
  if (here() !== 'book' && overlays.dismissTop()) return true;
  if (here() !== 'settings' && front?.current.escape?.()) return true;
  if (back()) return true;
  if (!isFullscreen()) return false;
  setFullscreen(false);
  return true;
}

const modal = () => overlays.top()?.kind === 'modal'; // it owns the keyboard
/**
 * The side buttons of the mouse: Back as above, and never through the WebView's own history. For the
 * app's window and for the pages of a book, whose events do not reach it.
 */
export function onSideButtons(target: Window | Document): () => void {
  const side = (e: Event) => {
    const { button, type } = e as MouseEvent;
    if (button !== 3 && button !== 4) return;
    e.preventDefault();
    if (type !== 'mouseup' || modal()) return;
    if (here() === 'book') front?.current.step?.(button === 3 ? 'back' : 'forward');
    else if (button === 3) back();
  };
  for (const type of ['mousedown', 'mouseup']) target.addEventListener(type, side);
  return () => {
    for (const type of ['mousedown', 'mouseup']) target.removeEventListener(type, side);
  };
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

/**
 * There is nothing to go back to in the library, so a key that the reader gave both to going back
 * and to something there means the latter (older versions let that be saved without a word).
 */
const meansBooks = (e: KeyboardEvent): boolean =>
  here() === 'library' &&
  actionsOf(eventChord(e), useSettings.getState().settings.keybindings).some((action) => inScope(action, 'library'));

/** The keys and mouse buttons that work on every screen. Once, for the whole app. */
export function useNavigationKeys(quit: () => void): void {
  useEffect(() => {
    const stop = installKeyRouter(window, {
      scopes: () => (here() === 'book' ? ['app'] : ['leave', 'library', 'app']),
      bindings: () => useSettings.getState().settings.keybindings,
      handle: (action, phase, event) => {
        if (phase === 'up') return true;
        switch (action) {
          case 'dismiss':
            return escape();
          case 'book.close':
          case 'history.back':
            if (meansBooks(event)) return false;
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
          case 'fullscreen.toggle':
            setFullscreen(!isFullscreen());
            return true;
          case 'app.quit':
            quit();
            return true;
          default:
            return false;
        }
      },
    });
    const stops = [
      stop,
      onSideButtons(window),
      windowState.subscribe(() => undefined), // known on every screen, and from one to the next
    ];
    return () => stops.forEach((end) => end());
  }, [quit]);
}
