import { useEffect, useRef, useState } from 'react';
import { ACTION_IDS } from '@contract/types';
import type { AppInfo, BossKeyStatus } from '@contract/types';
import { invoke, isAppError } from '../ipc/commands';
import { bossKeyFailureCopy, errorCopy } from '../ipc/errorCopy';
import { useSettings, flushSettings } from '../state/settingsStore';
import {
  CHAPTER_REGEX,
  dismissSettingsError,
  notifySettingsError,
  settingsErrorCopy,
} from '../state/settingsNotice';
import { toast } from 'sonner';
import { moveSummary } from '../state/importSummary';
import { useLibrary, errorMessage } from '../state/libraryStore';
import { DEFAULT_KEYMAP, actionScope, effectiveKeymap } from '../engine/input/keymap';
import { SettingsPage } from '../features/settings/SettingsPage';
import { actionLabel } from '../features/settings/actionLabels';
import { Button, Dialog } from '../ui/kit';
import styles from './SettingsScreen.module.css';

/**
 * Remembers what had focus when Settings opened (called while the first render runs: once it is on
 * screen the view behind is inert and has lost focus). The result gives focus back, or gives it to
 * the book's text when that control is gone, as a menu item is.
 */
function rememberFocus(): () => void {
  const from = document.activeElement as HTMLElement | null;
  return () => {
    if (from !== document.body) from?.focus({ preventScroll: true });
    if (document.activeElement === document.body)
      document
        .querySelector<HTMLElement>('[data-reading-surface]')
        ?.focus({ preventScroll: true });
  };
}

/** The usual words for this code are about the folder in use, which is fine. */
const folderProblem = (e: unknown) =>
  isAppError(e) && e.code === 'LIBRARY_FOLDER_INVALID'
    ? 'Folio cannot use this folder. Choose another one; your books have not been moved.'
    : errorCopy(e);

export function SettingsScreen({
  onBack,
  bossStatus,
  onBossStatus,
  info,
}: {
  onBack(): void;
  bossStatus: BossKeyStatus | null;
  onBossStatus(status: BossKeyStatus): void;
  info: AppInfo | null;
}) {
  const screen = useRef<HTMLDivElement>(null);
  const [restoreFocus] = useState(rememberFocus);
  /** The last failure this screen has shown: it needs no toast on the way out. */
  const shown = useRef<unknown>(null);
  useEffect(() => {
    // Focus the pane heading, not Back: no focus ring or tooltip on open.
    screen.current?.querySelector<HTMLElement>('[data-settings-autofocus]')?.focus();
    return () => {
      restoreFocus();
      // The last edit may still be on its way: report a failure where the user is now.
      void flushSettings()
        .then(() => useSettings.getState().error)
        .catch((e: unknown) => e)
        .then((e) => {
          if (e && e !== shown.current) notifySettingsError(e);
        });
    };
  }, [restoreFocus]);
  const { settings, patch, error, rejected } = useSettings();
  const keymap = effectiveKeymap(settings.keybindings);
  useEffect(() => {
    shown.current = error;
    dismissSettingsError(); // shown here from now on, or no longer true
  }, [error]);
  const [message, setMessage] = useState('');
  /** The folder that was chosen, and why it could not be used. */
  const [folder, setFolder] = useState<{ path: string | null; problem?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [libraryDir, setLibraryDir] = useState<string | null>(null);
  const boss = async (
    command: 'boss_set_shortcut' | 'boss_set_enabled',
    value: string | boolean,
  ) => {
    setMessage('');
    try {
      await flushSettings();
      const status =
        command === 'boss_set_shortcut'
          ? await invoke(command, { shortcut: value as string })
          : await invoke(command, { enabled: value as boolean });
      onBossStatus(status);
    } catch (e) {
      setMessage(errorMessage(e));
      throw e;
    }
  };
  const changeFolder = async (moveFiles: boolean) => {
    if (!folder || busy) return;
    const { path } = folder;
    setBusy(true);
    setMessage('');
    setFolder({ path });
    try {
      await flushSettings();
      const result = await invoke('library_set_folder', { path, moveFiles });
      setLibraryDir(result.libraryDir);
      setFolder(null);
      if (result.failed.length)
        setMessage(moveSummary(result, useLibrary.getState().books));
    } catch (e) {
      // In the dialog: the page behind it is dimmed, and out of reach.
      setFolder({ path, problem: folderProblem(e) });
      return;
    } finally {
      setBusy(false);
    }
    await useLibrary
      .getState()
      .refresh()
      .catch((e: unknown) => setMessage(errorMessage(e)));
  };
  const closeFolder = () => {
    if (!busy) setFolder(null);
  };
  const refusedRegex = rejected[CHAPTER_REGEX] as string | undefined;
  const books = useLibrary((s) => s.books.length);
  const existing =
    books > 1
      ? `Your ${books} books are`
      : books === 1
        ? 'Your book is'
        : 'Books already in the library are';
  return (
    <div ref={screen} style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, minHeight: 0 }}>
        <SettingsPage
          refusedRegex={refusedRegex}
          alerts={
            <>
              {bossStatus?.enabled && !bossStatus.registered && (
                <div role="alert">
                  {bossKeyFailureCopy(bossStatus.shortcut, bossStatus.error)}
                </div>
              )}
              {message ? <div role="alert">{message}</div> : null}
              {/* On its own pane the pattern's error is shown beside the field. */}
              {error && !(refusedRegex !== undefined && settings.ui.settingsLastPane === 'txtCjk') ? (
                <div role="alert">{settingsErrorCopy(error)}</div>
              ) : null}
            </>
          }
          settings={settings}
          pane={settings.ui.settingsLastPane}
          onPaneChange={(pane) => patch({ ui: { settingsLastPane: pane } })}
          onPatch={(p) => {
            try {
              patch(p);
            } catch (e) {
              setMessage(errorMessage(e));
            }
          }}
          onBack={onBack}
          bossStatus={bossStatus}
          debugBuild={info?.isDebugBuild}
          onBossShortcut={(chord) => boss('boss_set_shortcut', chord)}
          onBossEnabled={(enabled) => {
            void boss('boss_set_enabled', enabled).catch(() => undefined);
          }}
          libraryDir={
            libraryDir ?? settings.library.folder ?? info?.libraryDir ?? 'Loading library folder…'
          }
          onPickLibraryFolder={() => {
            void invoke('dialog_pick_folder', {})
              .then((path) => {
                if (path) setFolder({ path });
              })
              .catch((e: unknown) => setMessage(errorMessage(e)));
          }}
          onResetLibraryFolder={() => setFolder({ path: null })}
          appVersion={info?.appVersion ?? ''}
          contractVersion={info?.contractVersion ?? ''}
          keymap={ACTION_IDS.map((actionId) => ({
            actionId,
            label: actionLabel(actionId),
            scope: actionScope(actionId),
            chords: keymap[actionId] ?? [],
            defaults: DEFAULT_KEYMAP[actionId] ?? [],
          }))}
          onRebind={(id, chords) => patch({ keybindings: { [id]: chords } })}
          onResetBinding={(id) => patch({ keybindings: { [id]: null } })}
          onResetAllBindings={() => {
            const { keybindings } = settings;
            patch({ keybindings: null });
            toast('All shortcuts are back to their defaults.', {
              duration: 6000,
              action: { label: 'Undo', onClick: () => patch({ keybindings }) },
            });
          }}
        />
      </div>
      <Dialog
        open={folder !== null}
        onOpenChange={(open) => {
          if (!open) closeFolder();
        }}
        title="Move existing books?"
        description={`New books will be copied to:\n${folder?.path ?? 'The default library folder'}\n\n${existing} in the old folder and can only be opened after being moved.`}
        actions={
          <>
            {/* Not `disabled`: that would drop the focus to <body>. */}
            <Button aria-disabled={busy} variant="ghost" onClick={closeFolder}>
              Cancel
            </Button>
            <Button aria-disabled={busy} onClick={() => void changeFolder(false)}>
              Leave them
            </Button>
            <Button variant="primary" aria-disabled={busy} onClick={() => void changeFolder(true)}>
              {busy ? 'Moving…' : 'Move books'}
            </Button>
          </>
        }
      >
        {folder?.problem ? (
          <p role="alert" className={styles.problem}>
            {folder.problem}
          </p>
        ) : null}
      </Dialog>
    </div>
  );
}
