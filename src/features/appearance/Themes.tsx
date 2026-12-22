import { useRef, useState, type CSSProperties } from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { Preset } from '@contract/types';
import { Button, Dialog, DialogClose, Menu, toast } from '../../ui/kit';
import { errorCopy } from '../../ipc/errorCopy';
import { useSettings } from '../../state/settingsStore';
import kit from '../../ui/kit.module.css';
import styles from './appearance.module.css';

function ThemeNameDialog({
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
    const value = name.trim();
    if (!value) return setError('Enter a name.');
    if (presets.some((p) => p.id !== exceptId && p.name.toLowerCase() === value.toLowerCase()))
      return setError('A theme with this name already exists. Choose another name.');
    try {
      onSubmit(value);
      onClose();
    } catch (e) {
      setError(errorCopy(e));
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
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

/** "Night (low contrast)" does not fit under a swatch; the full name stays in the label. */
const shortName = (preset: Preset) =>
  preset.builtIn ? preset.name.replace(/\s*\(.*\)$/, '') : preset.name;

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
  const api = useSettings.getState;
  const { colors, font } = preset.style;
  const select = () => {
    const discarded = api().selectPreset(preset.id);
    if (discarded)
      toast(
        `Switched to ${shortName(preset)}. ${
          discarded.coloursOnly
            ? 'Your custom colours were removed.'
            : 'Your unsaved changes were discarded.'
        }`,
        {
          id: 'theme-switch',
          duration: 6000,
          action: { label: 'Undo', onClick: discarded.undo },
        },
      );
  };
  const remove = () => {
    const undo = api().deletePreset(preset.id);
    toast(`Deleted “${preset.name}”`, {
      duration: 6000,
      action: { label: 'Undo', onClick: undo },
    });
    onRemoved();
  };
  return (
    <div className={styles.theme} data-active={active}>
      <button
        type="button"
        className={styles.themeCard}
        aria-label={preset.name}
        aria-pressed={active}
        title={preset.builtIn && preset.name === shortName(preset) ? undefined : preset.name}
        onClick={select}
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
      {preset.builtIn ? null : (
        <Menu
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
            { label: 'Rename…', onSelect: onRename },
            { label: 'Delete', danger: true, onSelect: remove },
          ]}
        />
      )}
    </div>
  );
}

/** Theme swatches in their real colours, and what to do with edits made on top of one. */
export function Themes() {
  const presets = useSettings((s) => s.presetsList);
  const activeId = useSettings((s) => s.settings.activePresetId);
  const modified = useSettings((s) => Object.keys(s.settings.styleOverrides).length > 0);
  const [saving, setSaving] = useState(false);
  const [renaming, setRenaming] = useState<Preset | null>(null);
  const active = presets.find((p) => p.id === activeId);
  const api = useSettings.getState;
  const cards = useRef<HTMLDivElement>(null);
  /** Update, Reset changes and Delete take their own button away: keep the keyboard's place. */
  const keepFocus = () =>
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        cards.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    });
  const revert = () => {
    const discarded = api().revertPreset();
    if (discarded)
      toast('Your changes were removed.', {
        id: 'theme-switch',
        duration: 6000,
        action: { label: 'Undo', onClick: discarded.undo },
      });
    keepFocus();
  };
  return (
    <div className={styles.themeBlock}>
      <div ref={cards} className={styles.themes} role="group" aria-label="Themes">
        {presets.map((p) => (
          <ThemeCard
            key={p.id}
            preset={p}
            active={p.id === activeId}
            onRename={() => setRenaming(p)}
            onRemoved={keepFocus}
          />
        ))}
      </div>
      <div className={styles.themeActions}>
        <Button className={styles.smallButton} onClick={() => setSaving(true)}>
          Save as theme…
        </Button>
        {modified && active && !active.builtIn ? (
          <Button className={styles.smallButton} onClick={() => {
              api().updatePreset();
              keepFocus();
            }}
          >
            Update
          </Button>
        ) : null}
        {modified ? (
          <Button variant="ghost" className={styles.smallButton} onClick={revert}>
            Reset changes
          </Button>
        ) : null}
      </div>
      {saving ? (
        <ThemeNameDialog
          title="Save as theme"
          description="Keeps the current colours, font, size and spacing together, so you can switch back to them."
          initial=""
          onClose={() => setSaving(false)}
          onSubmit={(n) => api().saveAsPreset(n)}
        />
      ) : null}
      {renaming ? (
        <ThemeNameDialog
          title="Rename theme"
          initial={renaming.name}
          exceptId={renaming.id}
          onClose={() => setRenaming(null)}
          onSubmit={(n) => api().renamePreset(renaming.id, n)}
        />
      ) : null}
    </div>
  );
}
