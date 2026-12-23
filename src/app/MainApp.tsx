import { useCallback, useEffect, useRef, useState } from 'react';
import { useGiveBack } from '../ui/useFocusHome';
import type { BossKeyStatus, BookRecord } from '@contract/types';
import { toast } from 'sonner';
import { loadSettings, useSettings } from '../state/settingsStore';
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
import { useQuit } from './useQuit';
import { StartupScreen } from './StartupScreen';
import { StatsScreen } from './StatsScreen';
import { SettingsScreen } from './SettingsScreen';
import { watchKeyboardLayout } from '../engine/input/keyboardLayout';
import { pauseReading } from '../engine/input/pauseBus';
import {
  back,
  canLeave,
  closeBook,
  here,
  leaveScreens,
  openBook,
  openSettings,
  toLibrary,
  useNavigation,
  useNavigationKeys,
} from '../state/navigation';
import { useSettingsNotice } from '../state/settingsNotice';
import { bossKeyFailureCopy, errorCopy } from '../ipc/errorCopy';
const report = (e: unknown) => {
  console.warn(e);
  toast.error(errorCopy(e)); // #10: user copy, never the backend message
};
export default function MainApp() {
  const [, layoutChanged] = useState(0);
  useEffect(() => watchKeyboardLayout(() => layoutChanged((v) => v + 1)), []);
  const { screen, settings: settingsOpen } = useNavigation();
  const settingsScreen = useRef<HTMLDivElement>(null);
  useGiveBack(settingsOpen, settingsScreen);
  useSettingsNotice(!settingsOpen);
  const [bossStatus, setBossStatus] = useState<BossKeyStatus | null>(null);
  const info = useLibrary((s) => s.info);
  const [loaded, setLoaded] = useState(false);
  const opened = useLibrary((s) => s.opened);
  const openedData = useLibrary((s) => s.openedData);
  const openedAt = useLibrary((s) => s.openedAt);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const saveRef = useRef<(() => Promise<void>) | null>(null);
  const { quit, saveAll } = useQuit(saveRef, report);
  useNavigationKeys(quit);
  /**
   * A book asked for from outside (Explorer): the screen in front of it goes, an open book is saved.
   * False when it has to wait in the library.
   */
  const openFromOutside = useCallback((book: BookRecord) => {
    if (!canLeave()) return false;
    void (async () => {
      if (useLibrary.getState().opened?.id === book.id) return void (here() === 'settings' && back());
      await saveRef.current?.();
      if (await openBook(book.id)) leaveScreens();
    })().catch(report);
    return true;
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
      keep(await listen('app://session-ending', () => void saveAll()));
      keep(await listen('tray://open-settings', openSettings));
      keep(
        await listen('tray://open-library', () => {
          if (!canLeave()) return;
          pauseReading();
          void Promise.resolve(saveRef.current?.())
            .then(() => {
              leaveScreens();
              closeBook();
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
      keep(await useLibrary.getState().connect(toLibrary));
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
  }, [quit, saveAll, openFromOutside, attempt]);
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
      {/* A layer of its own: nothing in a screen can lie over Settings or a dialog, whatever its z-index. */}
      <div inert={settingsOpen || undefined} style={{ isolation: 'isolate' }}>
        {opened ? (
          <ReaderView
            key={opened.id}
            book={opened}
            openedData={openedData ?? undefined}
            openedAt={openedAt}
            onBack={closeBook}
            onQuit={quit}
            onSettings={openSettings}
            suspended={settingsOpen}
            saveRef={saveRef}
          />
        ) : screen.kind === 'stats' ? (
          <StatsScreen kept={screen.kept} />
        ) : screen.kind === 'notes' ? (
          <NotesScreen bookId={screen.bookId} kept={screen.kept} />
        ) : (
          <LibraryScreen />
        )}
      </div>
      {settingsOpen && (
        <div
          ref={settingsScreen}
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
