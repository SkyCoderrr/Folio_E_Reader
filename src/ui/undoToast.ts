import { toast } from 'sonner';
import { useSettings } from '../state/settingsStore';
import { overlays } from '../state/overlayStore';
import { effectiveKeymap, eventChord } from '../engine/input/keymap';
import { isEditing } from '../engine/input/keyRouter';

/** How long a way back is offered: it is the only one. */
export const UNDO_MS = 10_000;

export interface UndoToastOptions {
  /** Takes it back. What it returns selects what came back, as `[data-row="…"]`. */
  undo?: () => unknown;
  /** Of the button that does it. */
  label?: string;
  /** Another button, where there is nothing to take back. */
  action?: { label: string; onClick: () => void };
  duration?: number;
  /** Something failed: the message says so with its colour, and can be closed. */
  failed?: boolean;
  /** It went without its button: the time was over, or it was closed. */
  onGone?: () => void;
}
interface Message {
  about: string;
  id: string;
  undo?: () => unknown;
}
/** Those on screen, the newest last. */
let messages: Message[] = [];
let count = 0;

/** Takes the message about something away: what it says, or its Undo, is no longer true. */
export function dropToast(about: string): void {
  messages = messages.filter((m) => {
    if (m.about === about) toast.dismiss(m.id);
    return m.about !== about;
  });
}

/**
 * A message that can take back what it tells of, by its button or with Ctrl+Z. There is one for each
 * subject (`about`): a newer one takes the place of the older and stands in front, so it gets an id
 * of its own (Sonner updates a message with the same id where it is, behind the others).
 */
export function undoToast(about: string, text: string, options: UndoToastOptions = {}): void {
  const { undo, label = 'Undo', action, failed = false, duration = undo && UNDO_MS, onGone } = options;
  dropToast(about);
  const message: Message = { about, id: `${about}#${++count}`, undo };
  messages.push(message);
  const gone = () => {
    if (!messages.includes(message)) return;
    messages = messages.filter((m) => m !== message);
    onGone?.();
  };
  (failed ? toast.error : toast)(text, {
    id: message.id,
    duration,
    closeButton: failed || undefined,
    action: undo ? { label, onClick: () => void takeBack(message) } : action,
    onDismiss: gone,
    onAutoClose: gone,
  });
}

async function takeBack(message: Message): Promise<void> {
  if (!messages.includes(message)) return; // a double click
  dropToast(message.about);
  const back = await message.undo!();
  if (typeof back === 'string') focusRow(back);
}

/** What an Undo brought back takes the focus, if its list is on the screen, unless the reader reads on. */
function focusRow(row: string): void {
  requestAnimationFrame(() => {
    if (!document.activeElement?.closest('[data-reading-surface]'))
      document.querySelector<HTMLElement>(row)?.focus();
  });
}

/** Ctrl+Z by the letter; by the place of the key where the layout has other letters there. */
const isUndoKey = (e: KeyboardEvent) =>
  e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey &&
  (e.key.toLowerCase() === 'z' || (e.code === 'KeyZ' && !/^[a-z]$/i.test(e.key)));

/** Ctrl+Z outside a field, unless something covers the screen or the reader gave the key another job. */
export function onUndoKey(e: KeyboardEvent): void {
  if (!isUndoKey(e) || e.defaultPrevented || e.repeat || isEditing(e.target) || overlays.has('modal'))
    return;
  const keymap = effectiveKeymap(useSettings.getState().settings.keybindings);
  if (Object.values(keymap).some((chords) => chords.includes(eventChord(e)))) return;
  const newest = messages.findLast((m) => m.undo);
  if (!newest) return;
  e.preventDefault();
  void takeBack(newest);
}
