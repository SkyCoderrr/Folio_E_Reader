import { useCallback, useEffect, useRef, useState } from 'react';
import type { BossKeyStatus, BookRecord } from '@contract/types';
import { toast } from 'sonner';
import { loadSettings, flushSettings, useSettings } from '../state/settingsStore';
import { useLibrary } from '../state/libraryStore';
import { invoke } from '../ipc/commands';
import { listen } from '../ipc/events';
import { ReaderView } from '../features/reader/ReaderView';
import { DropOverlay } from '../features/library/DropOverlay';
import { Toaster } from '../ui/Toaster';
import { listenForBookDrops } from './dragDrop';
import { QuitContext } from './quitContext';
import { LibraryDialogs, LibraryScreen } from './LibraryScreen';
import { NotesScreen } from './NotesScreen';
import { copyDraft } from '../features/notes/copyDraft';
import { DRAFT_TOAST, noteEditor } from '../features/notes/noteEditor';
import { cancelNoteVisit, visitNote } from '../features/notes/noteVisit';
import { StartupScreen } from './StartupScreen';
import { StatsScreen } from './StatsScreen';
import { SettingsScreen } from './SettingsScreen';
import { installKeyRouter } from '../engine/input/keyRouter';
import { watchKeyboardLayout } from '../engine/input/keyboardLayout';
import { pauseReading } from '../engine/input/pauseBus';
import { overlays, useOverlay } from '../state/overlayStore';
import { useSettingsNotice } from '../state/settingsNotice';
import { bossKeyFailureCopy, errorCopy } from '../ipc/errorCopy';
const report = (e: unknown) => {
  console.warn(e);
  toast.error(errorCopy(e)); // #10: user copy, never the backend message
};
export default function MainApp() {
  const [, layoutChanged] = useState(0);
  useEffect(() => watchKeyboardLayout(() => layoutChanged((v) => v + 1)), []);
  const [statsOpen, setStatsOpen] = useState(false);
  /** The Notes screen: of one book, or of all (null). */
  const [notesOf, setNotesOf] = useState<{ bookId: string | null } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // #13: Settings is a full-window overlay; Escape closes it through the app router below.
  useOverlay('app.settings', 'screen', settingsOpen, () => setSettingsOpen(false));
  useSettingsNotice(!settingsOpen);
  const [bossStatus, setBossStatus] = useState<BossKeyStatus | null>(null);
  const info = useLibrary((s) => s.info);
  const settingsFrom = useRef<Element | null>(null);
  const openSettings = useCallback(() => {
    pauseReading();
    if (!document.querySelector('[data-settings-screen]')) settingsFrom.current = document.activeElement;
    setSettingsOpen(true);
  }, []);
  // The screen below is inert while Settings covers it, so focus goes back only after that.
  useEffect(() => {
    const from = settingsFrom.current as HTMLElement | null;
    if (settingsOpen || !from) return;
    settingsFrom.current = null;
    if (document.activeElement !== document.body) return;
    const home = from.isConnected && from !== document.body ? from : null;
    (home ?? document.querySelector<HTMLElement>('[data-reading-surface], [role="listbox"]'))?.focus({
      preventScroll: true,
    });
  }, [settingsOpen]);
  const [loaded, setLoaded] = useState(false);
  const opened = useLibrary((s) => s.opened);
  const openedData = useLibrary((s) => s.openedData);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const saveRef = useRef<(() => Promise<void>) | null>(null);
  const quitting = useRef(false);
  const draftWarned = useRef(false);
  const back = useCallback(() => useLibrary.getState().close(), []);
  const quit = useCallback(() => {
    if (quitting.current) return;
    quitting.current = true;
    void (async () => {
      // Native X / Alt+F4 and accessible caption activation share this bounded flush.
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all([saveRef.current?.(), flushSettings(), noteEditor.save()]),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 1500);
          }),
        ]);
      } catch (e) {
        console.warn('Position flush failed', e);
      } finally {
        clearTimeout(timer);
      }
      if (noteEditor.changed() && !draftWarned.current) {
        // Once: what was typed is worth a second close.
        draftWarned.current = true;
        quitting.current = false;
        toast.error('Your note could not be saved. Copy it, or close Folio again to quit without it.', {
          id: DRAFT_TOAST,
          duration: Infinity,
          // It may belong to a book that is not open, and then nothing else shows it.
          action: noteEditor.get()?.text.trim()
            ? { label: 'Copy note', onClick: () => void copyDraft() }
            : undefined,
        });
        return;
      }
      await invoke('app_quit', {});
    })().catch((e: unknown) => {
      quitting.current = false;
      report(e);
    });
  }, []);
  /** A book asked for from outside (Explorer): the screen in front of it goes, an open book is saved. */
  const openFromOutside = useCallback((book: BookRecord) => {
    void (async () => {
      const library = useLibrary.getState();
      if (library.opened?.id !== book.id) {
        await saveRef.current?.();
        await library.open(book.id);
      }
      setSettingsOpen(false);
      setStatsOpen(false);
      setNotesOf(null);
    })().catch(report);
  }, []);
  useEffect(() => {
    let disposed = false;
    const stops: (() => void)[] = [];
    const keep = (stop: () => void) => {
      if (disposed) stop();
      else stops.push(stop);
    };
    void (async () => {
      keep(await listen('app://close-requested', quit));
      keep(await listen('tray://open-settings', openSettings));
      keep(
        await listen('tray://open-library', () => {
          pauseReading();
          void Promise.resolve(saveRef.current?.())
            .then(() => {
              setSettingsOpen(false);
              setStatsOpen(false);
              setNotesOf(null);
              back();
            })
            .catch(report);
        }),
      );
      keep(await listen('boss://hidden', pauseReading));
      keep(await listen('boss://shown', () => undefined));
      const statusChanged = (status: BossKeyStatus) => {
        if (disposed || !status) return;
        setBossStatus(status);
        if (status.enabled && !status.registered)
          toast.error(bossKeyFailureCopy(status.shortcut, status.error), { id: 'boss-key-registration' });
      };
      keep(
        await listen('boss://register-failed', (event) => {
          statusChanged({ enabled: true, registered: false, ...event });
        }),
      );
      keep(
        await listen('settings://changed', ({ settings }) => {
          void useLibrary.getState().loadInfo().catch(report);
          useSettings.getState().replace(settings);
          setBossStatus((status) => (status ? { ...status, ...settings.bossKey } : status));
        }),
      );
      if (disposed) return;
      keep(await useLibrary.getState().connect());
      if (disposed) return;
      keep(
        await listenForBookDrops(setDragging, (paths) => {
          void useLibrary.getState().importPaths(paths).catch(report);
        }),
      );
      if (disposed) return;
      await loadSettings();
      statusChanged(await invoke('boss_get_status', {}));
      await useLibrary.getState().loadInfo();
      if (disposed) return;
      setLoaded(true);
      // Files Folio was started with, or is asked to open from now on.
      const takeFiles = () => void useLibrary.getState().takeOpenFiles(openFromOutside).catch(report);
      keep(await listen('app://open-files', takeFiles));
      takeFiles();
    })().catch((e: unknown) => {
      console.warn('Startup failed', e);
      if (!disposed) setError(errorCopy(e));
    });
    return () => {
      disposed = true;
      stops.forEach((stop) => stop());
    };
  }, [quit, back, openSettings, openFromOutside, attempt]);
  useEffect(
    () =>
      installKeyRouter(window, {
        // Escape ('dismiss', panel scope) closes Settings when it is the top overlay.
        scopes: () => (overlays.top()?.kind === 'screen' ? ['app', 'panel'] : ['app']),
        bindings: () => useSettings.getState().settings.keybindings,
        handle: (action, phase) => {
          if (phase === 'up') return true;
          if (action === 'dismiss') return overlays.dismissTop();
          if (action === 'settings.open') {
            if (overlays.top()?.kind === 'modal') return true; // never under an open dialog or menu
            openSettings();
            return true;
          }
          if (action === 'app.quit') {
            quit();
            return true;
          }
          return false;
        },
      }),
    [openSettings, quit],
  );
  if (!loaded)
    return (
      <>
        <Toaster />
        <StartupScreen
          problem={error}
          onQuit={quit}
          onRetry={() => {
            setError('');
            setAttempt((n) => n + 1);
          }}
        />
      </>
    );
  return (
    <QuitContext.Provider value={quit}>
      <Toaster />
      <div inert={settingsOpen || undefined}>
        {statsOpen ? (
          <StatsScreen
            onBack={() => setStatsOpen(false)}
            onOpenBook={(id) => {
              void useLibrary.getState().open(id).then((ok) => ok && setStatsOpen(false));
            }}
          />
        ) : notesOf ? (
          <NotesScreen
            bookId={notesOf.bookId}
            onBack={() => setNotesOf(null)}
            onOpen={async ({ bookId, id }) => {
              visitNote(bookId, id);
              const ok = await useLibrary.getState().open(bookId);
              if (ok) setNotesOf(null);
              else cancelNoteVisit();
              return ok;
            }}
          />
        ) : opened ? (
          <ReaderView
            key={opened.id}
            book={opened}
            openedData={openedData ?? undefined}
            onBack={back}
            onQuit={quit}
            onSettings={openSettings}
            suspended={settingsOpen}
            saveRef={saveRef}
          />
        ) : (
          <LibraryScreen onStats={() => setStatsOpen(true)}
            onNotes={(bookId) => setNotesOf({ bookId })}
            onSettings={openSettings}
          />
        )}
      </div>
      {settingsOpen && (
        <div
          data-settings-screen
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10,
            background: 'var(--surface-0)',
            overflow: 'auto',
          }}
        >
          <SettingsScreen
            onBack={() => setSettingsOpen(false)}
            bossStatus={bossStatus}
            onBossStatus={setBossStatus}
            info={info}
          />
        </div>
      )}
      <DropOverlay visible={dragging} />
      <LibraryDialogs />
    </QuitContext.Provider>
  );
}
