import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { toast } from 'sonner';
import { commitDraft } from '../engine/input/keyRouter';
import { copyDraft } from '../features/notes/copyDraft';
import { DRAFT_TOAST, noteEditor } from '../features/notes/noteEditor';
import { noteStore } from '../features/notes/noteStore';
import { settleWithin } from '../features/reader/session/settle';
import { invoke } from '../ipc/commands';
import { overlays } from '../state/overlayStore';
import { flushSettings } from '../state/settingsStore';

/** A second close counts once the warning could be read: a double click on the button is one close. */
const SEEN_MS = 1000;
/**
 * The native side waits 3 s for the answer (contract/events.md), and then ends the app without one.
 * What a reader wrote gets most of that; the place and the settings are not worth so long a wait.
 */
const PLACE_MS = 1500;
const NOTES_MS = 2500;

/** What would be lost if Folio ended now, and what to say of it. */
interface Unsaved {
  /** It is still being written, so it may well be saved in the end. */
  saving: boolean;
  /** The same as long as nothing is different: this was spoken of already. */
  key: string;
  text: string;
  undone: boolean;
  /** Words of a draft: its book may not be open, and then nothing else shows them. */
  words: boolean;
}
function unsaved(): Unsaved | null {
  const draft = noteEditor.changed() ? noteEditor.get() : null;
  const undone = noteStore.undone();
  const saving = noteStore.writing() || !!draft?.saving;
  const dialog = overlays.unsaved();
  if (!draft && !undone.length && !saving && !dialog) return null;
  const text = saving
    ? 'Your notes are still being saved. Folio closes once they are. Close it again to quit without them.'
    : draft && undone.length
      ? 'Your note could not be saved, and what you removed could not be restored. Close Folio again to quit without them.'
      : draft
        ? 'Your note could not be saved. Copy it, or close Folio again to quit without it.'
        : undone.length
          ? 'What you removed could not be restored. Try again, or close Folio again to quit without it.'
          : 'Your changes in this dialog are not applied yet. Close Folio again to quit without them.';
  const key = JSON.stringify([saving, draft && [draft.id, draft.text], undone, dialog]);
  return { saving, key, text, undone: undone.length > 0, words: !!draft?.text.trim() };
}

/** Closing the app. `saveRef`: saves what the open book has to save. */
export function useQuit(
  saveRef: RefObject<(() => Promise<void>) | null>,
  report: (error: unknown) => void,
) {
  const quitting = useRef(false);
  /** What the reader was told of, and when. */
  const told = useRef<{ key: string; at: number } | null>(null);
  /** Another number for every close: one that waits for a slow save ends with the next. */
  const turn = useRef(0);
  useEffect(() => () => void turn.current++, []);

  /** What may not be written yet. One that fails does not stop the others. */
  const saveAll = useCallback(async () => {
    commitDraft(document.activeElement);
    const failed = (e: unknown) => console.warn('Position flush failed', e);
    await Promise.all([
      settleWithin(PLACE_MS, [saveRef.current?.().catch(failed), flushSettings().catch(failed)]),
      // A card without words is no highlight yet: only what was changed is saved.
      settleWithin(NOTES_MS, [noteEditor.changed() ? noteEditor.save() : undefined, noteStore.settled()]),
    ]);
  }, [saveRef]);

  const quit = useCallback(() => {
    if (quitting.current) return;
    quitting.current = true;
    const mine = ++turn.current;
    const tell = ({ key, text, saving, undone, words }: Unsaved) => {
      if (told.current?.key !== key) told.current = { key, at: performance.now() };
      const stay = () => {
        turn.current++;
        told.current = null;
      };
      // The message that offers this lies behind the new one.
      const again = undone ? { label: 'Try again', onClick: noteStore.undoAgain } : undefined;
      const copy = words ? { label: 'Copy note', onClick: () => void copyDraft() } : undefined;
      // Every option is named: the message may take the place of one that had others.
      (saving ? toast : toast.error)(text, {
        id: DRAFT_TOAST,
        duration: saving ? Infinity : words ? 10_000 : undefined,
        action: saving ? { label: 'Stay open', onClick: stay } : (again ?? copy),
      });
    };
    /** It was only slow: closing goes on when it is saved. */
    const later = async () => {
      for (;;) {
        await noteStore.settled();
        await new Promise((resolve) => setTimeout(resolve)); // what the write leads to is done as well
        if (mine !== turn.current) return;
        const left = unsaved();
        if (left?.saving) continue;
        if (left) return tell(left);
        toast.dismiss(DRAFT_TOAST);
        return quit();
      }
    };
    void (async () => {
      // Native X / Alt+F4 and accessible caption activation share this bounded flush.
      await saveAll();
      const left = unsaved();
      const before = told.current;
      const known = !!left && before?.key === left.key;
      if (left && !(known && performance.now() - before.at > SEEN_MS)) {
        // Once: what was written is worth a second close.
        tell(left);
        // Free before the native side is: a close request that comes next must not be missed.
        quitting.current = false;
        const cancelled = invoke('app_quit_cancel', {});
        if (left.saving) void later();
        await cancelled;
        return;
      }
      await invoke('app_quit', {});
    })().catch((e: unknown) => {
      quitting.current = false;
      report(e);
    });
  }, [saveAll, report]);
  return { quit, saveAll };
}
