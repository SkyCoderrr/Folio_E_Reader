import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button, type ButtonProps } from '../../ui/Button';
import { IconButton } from '../../ui/IconButton';
import { errorCopy } from '../../ipc/errorCopy';
import { useSettings, type ThemeEdit } from '../../state/settingsStore';
import { ThemeNameDialog } from './Themes';
import {
  cancelThemeEdit,
  focusInvalidColour,
  focusTheme,
  nameProblem,
  resetTheme,
  saveThemeChanges,
  saveThemeEdit,
  shortName,
  startThemeEdit,
  suggestedName,
} from './themeActions';
import kit from '../../ui/kit.module.css';
import styles from './appearance.module.css';

/**
 * The buttons of the bar change places when pressed: the second click of a double-click was meant
 * for the button that was there before.
 */
function BarButton({ onPress, ...rest }: Omit<ButtonProps, 'onClick'> & { onPress: () => void }) {
  return (
    <Button className={styles.smallButton} onClick={(e) => e.detail > 1 || onPress()} {...rest} />
  );
}

/** The name of the theme being edited, and the two ways to end the edit. */
function EditBar({ edit, bar }: { edit: ThemeEdit; bar: RefObject<HTMLDivElement | null> }) {
  const presets = useSettings((s) => s.presetsList);
  const [problem, setProblem] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const setName = useSettings.getState().setEditName;
  const save = () => {
    let wrong = nameProblem(edit.name, presets, edit.id);
    if (!wrong && focusInvalidColour(bar.current)) return;
    try {
      if (!wrong) saveThemeEdit();
    } catch (e) {
      wrong = errorCopy(e);
    }
    setProblem(wrong);
    if (wrong) input.current?.focus();
    else focusTheme(bar.current, edit.id);
  };
  const saved = presets.find((p) => p.id === edit.id)?.name ?? edit.name;
  return (
    <>
      <div className={styles.barHead}>
        <label className={kit.label} htmlFor={id}>
          Theme name
        </label>
        <input
          ref={input}
          id={id}
          className={kit.input}
          aria-invalid={problem !== ''}
          aria-describedby={problem ? `${id}-problem` : undefined}
          value={edit.name}
          maxLength={60}
          spellCheck={false}
          onChange={(e) => {
            setName(e.target.value);
            setProblem('');
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault(); // focus moves to a button, which this press must not click
              save();
            } else if (e.key === 'Escape' && (edit.name !== saved || problem)) {
              e.preventDefault(); // what was typed goes first; the next Escape is the panel's
              setName(saved);
              setProblem('');
            }
          }}
        />
      </div>
      <div className={styles.barActions}>
        <BarButton variant="primary" onPress={save}>
          Save changes
        </BarButton>
        <BarButton
          onPress={() => {
            cancelThemeEdit();
            focusTheme(bar.current, edit.id, true);
          }}
        >
          Cancel
        </BarButton>
      </div>
      {problem ? (
        <p id={`${id}-problem`} role="alert" className={kit.fieldError}>
          {problem}
        </p>
      ) : null}
    </>
  );
}

/**
 * The theme in use and what can be done with it: edit it, keep the changes made to it, or, while it
 * is being edited, name it, save or cancel. It has the same height in every state, so nothing moves
 * under a slider at its first step away from the saved theme.
 */
export function ThemeBar() {
  const presets = useSettings((s) => s.presetsList);
  const active = useSettings((s) => s.presetsList.find((p) => p.id === s.settings.activePresetId));
  const modified = useSettings((s) => Object.keys(s.settings.styleOverrides).length > 0);
  const edit = useSettings((s) => s.edit);
  const [naming, setNaming] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  /** An edit begun here takes the keyboard to the name; one found on opening does not. */
  const editing = edit !== null;
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (editing && !wasEditing.current)
      bar.current?.querySelector('input')?.focus({ preventScroll: true });
    wasEditing.current = editing;
  }, [editing]);
  if (!active) return null;
  const own = !active.builtIn;
  return (
    <div
      ref={bar}
      className={styles.themeBar}
      role="group"
      aria-label={edit ? 'Edit theme' : 'Current theme'}
    >
      {edit ? (
        <EditBar key={edit.id} edit={edit} bar={bar} />
      ) : (
        <>
          <div className={styles.barHead}>
            <div className={styles.barTheme}>
              <span className={styles.barName} title={active.name}>
                {shortName(active)}
              </span>
              <span className={styles.barState} aria-live="polite" data-own={own || undefined}>
                {modified ? (own ? 'Unsaved changes' : 'Changed') : ''}
              </span>
            </div>
          </div>
          <div className={styles.barActions}>
            {own && modified ? (
              <BarButton
                key="save"
                variant="primary"

                onPress={() => {
                  if (focusInvalidColour(bar.current)) return;
                  saveThemeChanges();
                  focusTheme(bar.current);
                }}
              >
                Save changes
              </BarButton>
            ) : null}
            {own && !modified ? (
              <BarButton
                key="edit"

                onPress={() => startThemeEdit(active)}
              >
                Edit theme…
              </BarButton>
            ) : null}
            <BarButton
              key="new"

              onPress={() => {
                if (!focusInvalidColour(bar.current)) setNaming(true);
              }}
            >
              {own ? 'Save as new…' : 'Save as theme…'}
            </BarButton>
            {modified ? (
              <IconButton
                key="reset"
                label="Reset changes"
                align="end"
                onClick={() => {
                  resetTheme();
                  focusTheme(bar.current);
                }}
              >
                <RotateCcw size={16} strokeWidth={1.5} aria-hidden />
              </IconButton>
            ) : null}
          </div>
        </>
      )}
      {naming ? (
        <ThemeNameDialog
          title={own ? 'Save as new theme' : 'Save as theme'}
          description={
            own && modified
              ? `Keeps the current colours, font, size and spacing together. “${active.name}” stays as it was saved.`
              : 'Keeps the current colours, font, size and spacing together, so you can switch back to them.'
          }
          initial={suggestedName(active, presets)}
          onClose={() => setNaming(false)}
          onSubmit={(n) => useSettings.getState().saveAsPreset(n)}
        />
      ) : null}
    </div>
  );
}
