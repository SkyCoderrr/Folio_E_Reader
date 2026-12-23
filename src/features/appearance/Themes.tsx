import { useRef, useState, type CSSProperties } from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { Preset } from '@contract/types';
import { Button, Dialog, DialogClose, Menu } from '../../ui/kit';
import { errorCopy } from '../../ipc/errorCopy';
import { useSettings } from '../../state/settingsStore';
import {
  deleteTheme,
  focusTheme,
  nameProblem,
  selectTheme,
  shortName,
  startThemeEdit,
} from './themeActions';
import kit from '../../ui/kit.module.css';
import { Tooltip } from '../../ui/Tooltip';
import styles from './appearance.module.css';

export function ThemeNameDialog({
  title,
  description,
  initial,
  onClose,
  onSubmit,
  exceptId,
}: {
  title: string;
  description?: string;
  initial: string;
  onClose: () => void;
  onSubmit: (name: string) => void;
  exceptId?: string;
}) {
  const presets = useSettings((s) => s.presetsList);
  const [name, setName] = useState(initial);
  const [error, setError] = useState('');
  const submit = () => {
    const problem = nameProblem(name, presets, exceptId);
    if (problem) return setError(problem);
    try {
      onSubmit(name.trim());
      onClose();
    } catch (e) {
      setError(errorCopy(e));
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      dirty={name !== initial}
      title={title}
      description={description}
      actions={
        <>
          <DialogClose>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <Button variant="primary" onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <div className={styles.nameField}>
        <input
          className={kit.input}
          aria-label="Theme name"
          placeholder="Theme name"
          aria-invalid={error !== ''}
          aria-describedby={error ? 'theme-name-error' : undefined}
          value={name}
          maxLength={60}
          onFocus={(e) => e.target.select()} // a suggested name gives way to typing
          onChange={(e) => {
            setName(e.target.value);
            setError('');
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            // Closing hands focus to the button that opened this: the same press must not click it.
            e.preventDefault();
            submit();
          }}
        />
        {error ? (
          <p id="theme-name-error" role="alert" className={kit.fieldError}>
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

function ThemeCard({
  preset,
  active,
  onRename,
  onRemoved,
}: {
  preset: Preset;
  active: boolean;
  onRename: () => void;
  onRemoved: () => void;
}) {
  const { colors, font } = preset.style;
  return (
    <div className={styles.theme} data-active={active} data-theme-id={preset.id}>
      <Tooltip label={preset.builtIn && preset.name === shortName(preset) ? undefined : preset.name}>
        <button
          type="button"
          className={styles.themeCard}
          aria-label={preset.name}
          aria-pressed={active}
          onClick={() => selectTheme(preset)}
        >
          <span
            className={styles.swatch}
            style={
              {
                '--theme-bg': colors.background,
                '--theme-text': colors.text,
                '--theme-accent': colors.accent,
                fontFamily: `"${font.latin}", ${font.fallback}`,
              } as CSSProperties
            }
          />
          <span className={styles.themeName}>{shortName(preset)}</span>
        </button>
      </Tooltip>
      {preset.builtIn ? null : (
        <Menu
          tooltip={{ label: `${preset.name} options` }}
          trigger={
            <button
              type="button"
              className={styles.themeMore}
              aria-label={`${preset.name} options`}
            >
              <MoreHorizontal size={14} strokeWidth={1.5} aria-hidden />
            </button>
          }
          items={[
            { label: 'Edit…', onSelect: () => startThemeEdit(preset) },
            { label: 'Rename…', onSelect: onRename },
            {
              label: 'Delete',
              danger: true,
              onSelect: () => {
                deleteTheme(preset);
                onRemoved();
              },
            },
          ]}
        />
      )}
    </div>
  );
}

/** Theme swatches in their real colours. What can be done with the one in use: ThemeBar. */
export function Themes() {
  const presets = useSettings((s) => s.presetsList);
  const activeId = useSettings((s) => s.settings.activePresetId);
  const [renaming, setRenaming] = useState<Preset | null>(null);
  const cards = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={cards} className={styles.themes} role="group" aria-label="Themes">
        {presets.map((p) => (
          <ThemeCard
            key={p.id}
            preset={p}
            active={p.id === activeId}
            onRename={() => setRenaming(p)}
            onRemoved={() => focusTheme(cards.current)}
          />
        ))}
      </div>
      {renaming ? (
        <ThemeNameDialog
          title="Rename theme"
          initial={renaming.name}
          exceptId={renaming.id}
          onClose={() => setRenaming(null)}
          onSubmit={(n) => useSettings.getState().renamePreset(renaming.id, n)}
        />
      ) : null}
    </>
  );
}
