import { useEffect } from 'react';
import { toast } from 'sonner';
import { eventChord, effectiveKeymap } from '../engine/input/keymap';
import { isEditing } from '../engine/input/keyRouter';
import { errorCopy } from '../ipc/errorCopy';
import { invoke } from '../ipc/commands';
import { useLibrary } from '../state/libraryStore';
import { overlays } from '../state/overlayStore';
import { useSettings } from '../state/settingsStore';
import { windowState } from '../ui/useWindowState';

const setFullscreen = (fullscreen: boolean) => {
  void invoke('window_set_fullscreen', { fullscreen }).catch((e: unknown) => {
    console.warn('window command failed', e);
    toast.error(errorCopy(e));
  });
};

/** In a text field only a chord that types nothing is a shortcut. */
const types = (chord: string) => !/^(Ctrl|Alt)\+|^(Shift\+)?F\d+$/.test(chord);

/** A book on screen decides itself what Escape does there (panels first, then full screen). */
const readerOwnsEscape = () => useLibrary.getState().opened !== null && !overlays.has('screen');

/**
 * Full screen belongs to the window, not to the book: F11 (or its rebinding) toggles it on every
 * screen, over dialogs and from text fields too, and Escape leaves it when nothing is open that
 * Escape would close first.
 */
export function useFullscreenKeys(): void {
  useEffect(() => {
    let held: string | null = null; // the book forwards its key events, so one press can come twice
    let covered = false;
    let filled = false;
    // Before anyone handles the key: a dialog closed by this very Escape still counts as open, and a
    // search field cleared by it still counts as filled.
    const before = (e: KeyboardEvent) => {
      covered = overlays.any();
      filled = isEditing(e.target) && !!(e.target as HTMLInputElement).value;
    };
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.repeat || held === e.code) return;
      const chord = eventChord(e);
      const map = effectiveKeymap(useSettings.getState().settings.keybindings);
      const editing = isEditing(e.target);
      const fullscreen = windowState.get()?.fullscreen ?? false;
      if (map['fullscreen.toggle']?.includes(chord)) {
        if (editing && types(chord)) return;
        setFullscreen(!fullscreen);
      } else if (map.dismiss?.includes(chord)) {
        if (!fullscreen || covered || filled || readerOwnsEscape()) return;
        setFullscreen(false);
      } else return;
      held = e.code;
      e.preventDefault();
    };
    const release = () => {
      held = null;
    };
    const stop = windowState.subscribe(() => undefined); // keep the state known on every screen
    window.addEventListener('keydown', before, true);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', release);
    return () => {
      stop();
      window.removeEventListener('keydown', before, true);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', release);
    };
  }, []);
}
