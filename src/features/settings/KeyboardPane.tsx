import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { ActionId, BossKeyStatus, Chord } from '@contract/types';
import { isAppError } from '../../ipc/commands';
import { errorCopy } from '../../ipc/errorCopy';
import { useOverlay } from '../../state/overlayStore';
import { Button, ResetDot, Switch } from '../../ui/kit';
import { Tooltip } from '../../ui/Tooltip';
import {
  MAX_CHORDS_PER_ACTION,
  actionUsing,
  chordFromEvent,
  findConflicts,
  formatChord,
  isReserved,
  normalizeChord,
  sameChords,
  validateBossChord,
  type KeymapRow,
} from './chords';
import { Group, Row } from './controls';
import styles from './settings.module.css';

export interface KeymapEntry extends KeymapRow {
  actionId: ActionId;
}

export interface KeyboardPaneProps {
  keymap: KeymapEntry[];
  bossChord: Chord;
  bossEnabled: boolean;
  debugBuild?: boolean;
  bossStatus: BossKeyStatus | null;
  onBossShortcut: (chord: Chord) => Promise<void>;
  onBossEnabled: (b: boolean) => void;
  onRebind: (actionId: ActionId, chords: string[]) => void;
  onResetBinding: (actionId: ActionId) => void;
  onResetAllBindings: () => void;
}

type Target = 'boss' | ActionId;
interface Notice {
  target: Target;
  success?: boolean;
  text: string;
  /** Present for a same-scope conflict: offers Replace, which takes the chords from their actions. */
  replace?: () => void;
}

const SCOPE_TITLES: Record<string, string> = {
  reader: 'Reader',
  'reader.autoscroll': 'Reader while auto-scroll is running',
  library: 'Library',
  app: 'App',
};

/** “Find in book” and “Search the library” */
const names = (rows: KeymapEntry[]) =>
  rows
    .map((r) => `“${r.label}”`)
    .join(', ')
    .replace(/, (?=[^,]*$)/, ' and ');

function Chip({ chord, onRemove, label }: { chord: string; onRemove?: () => void; label: string }) {
  return (
    <span className={styles.chip}>
      {formatChord(chord)}
      {onRemove ? (
        <Tooltip label={`Remove ${formatChord(chord)}`}>
          <button
            type="button"
            className={styles.chipX}
            aria-label={`Remove ${formatChord(chord)} from ${label}`}
            onClick={onRemove}
          >
            <X size={12} strokeWidth={1.5} aria-hidden />
          </button>
        </Tooltip>
      ) : null}
    </span>
  );
}

export function KeyboardPane(p: KeyboardPaneProps) {
  const [recording, setRecording] = useState<Target | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const isBoss = (chord: string) =>
    p.bossEnabled && normalizeChord(chord) === normalizeChord(p.bossChord);
  /** After a button that removed itself: back to the row's Record button. */
  const focusRow = (id: Target) =>
    root.current?.querySelector<HTMLElement>(`[data-record="${id}"]`)?.focus();

  async function commitBoss(chord: string) {
    const verdict = validateBossChord(chord, p.debugBuild);
    if (!verdict.ok) {
      setNotice({
        target: 'boss',
        text:
          verdict.reason === 'reserved'
            ? `${formatChord(chord)} is reserved by Windows. Pick another shortcut.`
            : verdict.reason === 'typesText'
              ? `${formatChord(chord)} types a character in other apps. Add Ctrl or Alt.`
              : `${formatChord(chord)} needs Ctrl, Alt or Shift. Pause, Scroll Lock and F13–F24 also work on their own.`,
      });
      return;
    }
    const used = actionUsing(p.keymap, chord);
    if (used) {
      setNotice({
        target: 'boss',
        text: `${formatChord(chord)} is already used by “${used.label}”. Pick another shortcut, or remove it there first.`,
      });
      return;
    }
    setNotice(null);
    try {
      await p.onBossShortcut(chord);
      setNotice({ target: 'boss', text: `${formatChord(chord)} is ready.`, success: true });
    } catch (e) {
      setNotice({
        target: 'boss',
        text: isAppError(e) && e.code === 'SHORTCUT_IN_USE'
          ? 'In use by another app. Try another shortcut.'
          : errorCopy(e),
      });
    }
  }

  function commitAction(actionId: ActionId, chord: string) {
    const row = p.keymap.find((r) => r.actionId === actionId);
    if (!row) return;
    if (isReserved(chord, p.debugBuild)) {
      setNotice({
        target: actionId,
        text: `${formatChord(chord)} is reserved by Windows and can't be used.`,
      });
      return;
    }
    if (row.chords.some((c) => normalizeChord(c) === chord)) {
      setNotice({
        target: actionId,
        text: `${formatChord(chord)} is already assigned to this action.`,
      });
      return;
    }
    if (isBoss(chord)) {
      setNotice({
        target: actionId,
        text: `${formatChord(chord)} is your boss key, which Windows takes before the book does. Pick another shortcut.`,
      });
      return;
    }
    const others = findConflicts(p.keymap, actionId, chord);
    if (others.length) {
      setNotice({
        target: actionId,
        text: `${formatChord(chord)} is already used by ${names(others)}.`,
        replace: () => {
          take(others, [chord]);
          p.onRebind(actionId, [...row.chords, chord]);
        },
      });
      return;
    }
    setNotice(null);
    p.onRebind(actionId, [...row.chords, chord]);
  }

  /** Frees the chords: one write for each action, which can hold several of them. */
  const take = (from: Iterable<KeymapEntry>, chords: string[]) => {
    const taken = new Set(chords.map(normalizeChord));
    for (const row of from)
      p.onRebind(
        row.actionId,
        row.chords.filter((c) => !taken.has(normalizeChord(c))),
      );
  };

  /** The defaults may have been given to other actions since: say so before taking them back. */
  function reset(row: KeymapEntry) {
    const taken = row.defaults.flatMap((chord) => {
      const others = findConflicts(p.keymap, row.actionId, chord);
      return others.length ? [{ chord, others }] : [];
    });
    if (!taken.length) {
      setNotice(null);
      p.onResetBinding(row.actionId);
      return;
    }
    setNotice({
      target: row.actionId,
      text: `The default ${taken.map((t) => `${formatChord(t.chord)} is now used by ${names(t.others)}`).join(', and ')}.`,
      replace: () => {
        take(
          new Set(taken.flatMap((t) => t.others)),
          taken.map((t) => t.chord),
        );
        p.onResetBinding(row.actionId);
      },
    });
  }

  // An open question is on top: Escape answers Cancel, wherever the focus is.
  const answer = (yes: boolean) => {
    if (!notice?.replace) return;
    focusRow(notice.target);
    if (yes) notice.replace();
    setNotice(null);
  };
  useOverlay(useId(), 'popover', !!notice?.replace, () => answer(false));

  // Capture the next chord. Esc cancels recording, so Esc is bound by Reset, not by recording. So
  // does whatever else the reader turns to: a press outside the row, or another window.
  useEffect(() => {
    if (!recording) return;
    const cancel = () => setRecording(null);
    const onPress = (e: PointerEvent) => {
      if (!(e.target as Element).closest('[data-recording]')) cancel();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        cancel(); // Tab moves on, as it does everywhere: focus leaves with it
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        cancel();
        return;
      }
      const chord = chordFromEvent(e);
      if (!chord) return;
      cancel();
      if (recording === 'boss') void commitBoss(chord);
      else commitAction(recording, chord);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('blur', cancel);
    };
  });

  const bossNotice = notice?.target === 'boss' ? notice : null;
  const clash = p.bossEnabled ? actionUsing(p.keymap, p.bossChord) : null;
  const bossFailed = p.bossStatus?.enabled && !p.bossStatus.registered;
  const scopes = Object.keys(SCOPE_TITLES).filter((s) => p.keymap.some((r) => r.scope === s));
  const anyModified = p.keymap.some((r) => !sameChords(r.chords, r.defaults));

  return (
    <div ref={root} className={styles.paneBody}>
      <Group title="Boss key">
        {bossFailed ? (
          <div className={styles.banner} role="alert">
            <span>
              {p.bossStatus?.error?.code === 'SHORTCUT_IN_USE'
                ? `Another app is already using ${formatChord(p.bossStatus.shortcut)}. Pick a different shortcut.`
                : `The boss key couldn't be registered (${formatChord(p.bossStatus?.shortcut ?? p.bossChord)}). Pick a different shortcut.`}
            </span>
            <Button
              onClick={() => {
                setRecording('boss');
                focusRow('boss');
              }}
            >
              Change…
            </Button>
          </div>
        ) : null}
        <Row
          title="Hide window instantly"
          hint="Hides the window and its taskbar button, from any app. Press it again to bring Folio back."
        >
          <Switch label="Enabled" checked={p.bossEnabled} onChange={p.onBossEnabled} />
        </Row>
        <div className={styles.keyTable}>
          <div className={styles.keyRow} data-recording={recording === 'boss' || undefined}>
            <div className={styles.keyLabel}>Shortcut</div>
            <div className={styles.chips}>
              {recording === 'boss' ? <Recording /> : <Chip chord={p.bossChord} label="Boss key" />}
            </div>
            <div className={styles.keyAction}>
              <Button
                variant="ghost"
                className={styles.recordBtn}
                data-record="boss"
                onClick={() => {
                  setNotice(null);
                  setRecording(recording === 'boss' ? null : 'boss');
                }}
              >
                {recording === 'boss' ? 'Cancel' : 'Record'}
              </Button>
            </div>
          </div>
        </div>
        {bossNotice ? (
          <div className={bossNotice.success ? undefined : styles.error} role={bossNotice.success ? "status" : "alert"}>
            {bossNotice.text}
          </div>
        ) : null}
        {clash && !bossNotice ? (
          <div className={styles.error} role="alert">
            {formatChord(p.bossChord)} is also used by “{clash.label}”, which cannot work while the
            boss key is on. Change one of them.
          </div>
        ) : null}
      </Group>

      <section className={styles.group}>
        <div className={styles.groupHead}>
          <h3 className={styles.groupTitle}>Shortcuts</h3>
          {anyModified ? (
            <Button
              variant="ghost"
              className={styles.groupHeadAction}
              onClick={() => {
                // This button goes once everything has its default: on to the first shortcut.
                root.current?.querySelector<HTMLElement>('[data-field-focus]')?.focus();
                setNotice(null);
                p.onResetAllBindings();
              }}
            >
              Reset all to defaults
            </Button>
          ) : null}
        </div>
        {scopes.map((scope) => (
          <div key={scope} className={styles.keyTable}>
            <h4 className={styles.scopeTitle}>{SCOPE_TITLES[scope]}</h4>
            {p.keymap
              .filter((r) => r.scope === scope)
              .map((r) => {
                const n = notice?.target === r.actionId ? notice : null;
                const isRec = recording === r.actionId;
                const full = r.chords.length >= MAX_CHORDS_PER_ACTION;
                const modified = !sameChords(r.chords, r.defaults);
                return (
                  <div
                    key={r.actionId}
                    className={styles.keyRow}
                    data-field=""
                    data-recording={isRec || undefined}
                  >
                    <div className={styles.keyLabel}>
                      <span className={styles.keyLabelText}>{r.label}</span>
                      {modified ? (
                        <ResetDot label={r.label} onReset={() => reset(r)} />
                      ) : null}
                    </div>
                    <div className={styles.chips}>
                      {r.chords.length === 0 && !isRec ? (
                        <span className={styles.unassigned}>Unassigned</span>
                      ) : null}
                      {r.chords.map((c) => (
                        <Chip
                          key={c}
                          chord={c}
                          label={r.label}
                          onRemove={() => {
                            setNotice(null);
                            focusRow(r.actionId);
                            take([r], [c]);
                          }}
                        />
                      ))}
                      {isRec ? <Recording /> : null}
                    </div>
                    <div className={styles.keyAction}>
                      {/* One button for both, so focus stays put while recording. */}
                      <Button
                        variant="ghost"
                        className={styles.recordBtn}
                        data-record={r.actionId}
                        data-field-focus=""
                        aria-label={isRec ? undefined : `Add shortcut for ${r.label}`}
                        aria-disabled={full}
                        onClick={() => {
                          setNotice(null);
                          if (isRec) setRecording(null);
                          else if (full)
                            setNotice({
                              target: r.actionId,
                              text: `An action can have ${MAX_CHORDS_PER_ACTION} shortcuts. Remove one first.`,
                            });
                          else setRecording(r.actionId);
                        }}
                      >
                        {isRec ? 'Cancel' : 'Record'}
                      </Button>
                    </div>
                    {n ? (
                      <div className={styles.notice} role="alert">
                        <span>{n.text}</span>
                        {n.replace ? (
                          <>
                            <Button onClick={() => answer(true)}>Replace</Button>
                            <Button variant="ghost" onClick={() => answer(false)}>
                              Cancel
                            </Button>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
          </div>
        ))}
      </section>
    </div>
  );
}

function Recording() {
  return (
    <span className={styles.recording} role="status">
      Press a shortcut…
    </span>
  );
}
