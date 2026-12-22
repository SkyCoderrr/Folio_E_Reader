import type { Preset } from '@contract/types';
import { toast } from '../../ui/kit';
import { useSettings, type Discarded } from '../../state/settingsStore';

const api = () => useSettings.getState();
const NAME_MAX = 60;

/** "Night (low contrast)" does not fit under a swatch; the full name stays in the label. */
export const shortName = (preset: Preset) =>
  preset.builtIn ? preset.name.replace(/\s*\(.*\)$/, '') : preset.name;

const quoted = (preset: Preset) => (preset.builtIn ? shortName(preset) : `“${preset.name}”`);
const byId = (id: string) => api().presetsList.find((p) => p.id === id)!;

const taken = (name: string, presets: readonly Preset[], exceptId?: string) =>
  presets.some((p) => p.id !== exceptId && p.name.toLowerCase() === name.toLowerCase());

/** What is wrong with a theme name; '' when it can be used. */
export function nameProblem(name: string, presets: readonly Preset[], exceptId?: string): string {
  const value = name.trim();
  if (!value) return 'Enter a name.';
  return taken(value, presets, exceptId)
    ? 'A theme with this name already exists. Choose another name.'
    : '';
}

/** A free name for a theme made from this one: "Dark (custom)" (RS-08), or "Evening 2". */
export function suggestedName(from: Preset, presets: readonly Preset[]): string {
  const stem = from.builtIn ? shortName(from) : from.name.replace(/\s+\d+$/, '');
  const name = (n: number) => {
    const end = from.builtIn ? ` (custom${n > 1 ? ` ${n}` : ''})` : ` ${n + 1}`;
    return [...stem].slice(0, NAME_MAX - end.length).join('') + end;
  };
  let n = 1;
  while (taken(name(n), presets)) n++;
  return name(n);
}

const MESSAGE = 'theme-switch';
/** Counts the steps, so that a message that had to wait does not cover a later one. */
let step = 0;

/** Every theme message takes the place of the one before: only the last step can be undone. */
function say(text: string, discarded?: Discarded | null, label = 'Undo') {
  step++;
  const onClick = (e: { preventDefault(): void }) => {
    const { edit } = api();
    const name = edit && byId(edit.id).name;
    const interrupted = discarded?.undo();
    if (!interrupted) return;
    e.preventDefault(); // the message stays and says something new
    say(`You are no longer editing “${name}”.`, interrupted);
  };
  toast(text, {
    id: MESSAGE,
    duration: 6000,
    action: discarded ? { label, onClick } : undefined,
  });
}

/** Says that a theme is saved once it is; a write that fails has its own notice (settingsNotice). */
function sayWhenSaved(id: string, ...message: Parameters<typeof say>) {
  const { updatedAt } = byId(id);
  const mine = ++step;
  void api()
    .flush()
    .then(
      () => {
        const saved = api().settings.presets.find((p) => p.id === id);
        // An older one is back when the content was refused.
        if (mine === step && saved && saved.updatedAt >= updatedAt) say(...message);
      },
      () => undefined,
    );
}

/** Marks what holds the themes and their controls (the panel, the group in Settings). */
export const THEMES_ROOT = { 'data-themes-root': '' };

/**
 * A step that takes its own button away leaves the keyboard on a theme: its card, or the button of
 * its menu, which is where Edit was chosen.
 */
export function focusTheme(from: Element | null, id = api().settings.activePresetId, menu = false) {
  const root = from?.closest('[data-themes-root]');
  requestAnimationFrame(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    const theme = root?.querySelector(`[data-theme-id="${CSS.escape(id)}"]`);
    const buttons = theme?.querySelectorAll('button');
    (menu ? buttons?.[1] : buttons?.[0])?.focus();
  });
}

/**
 * A colour typed wrong is not part of what would be saved: the cursor goes back to it, beside its
 * message. Returns whether there was one.
 */
export function focusInvalidColour(from: Element | null): boolean {
  const field = from
    ?.closest('[data-themes-root]')
    ?.querySelector<HTMLElement>('[data-field] [aria-invalid="true"]');
  field?.focus();
  return !!field;
}

export function selectTheme(preset: Preset) {
  // Its changes are given up with Reset changes, not by pressing the theme already in use.
  if (preset.id === api().settings.activePresetId) return;
  const discarded = api().selectPreset(preset.id);
  if (discarded)
    say(
      `Switched to ${shortName(preset)}. ${
        discarded.coloursOnly
          ? 'Your custom colours were removed.'
          : 'Your unsaved changes were discarded.'
      }`,
      discarded,
    );
}

export function deleteTheme(preset: Preset) {
  const undo = api().deletePreset(preset.id);
  toast(`Deleted “${preset.name}”`, {
    duration: 6000,
    action: { label: 'Undo', onClick: undo },
  });
}

export function startThemeEdit(preset: Preset) {
  const { settings } = api();
  const other = settings.activePresetId !== preset.id && api().isModified();
  const before = byId(settings.activePresetId);
  api().startEdit(preset.id);
  // They are kept for as long as the app runs: what is stored holds one set of unsaved changes.
  if (other)
    say(
      `Editing “${preset.name}”. Your unsaved changes to ${quoted(before)} come back if you cancel before closing Folio.`,
    );
  else {
    step++;
    toast.dismiss(MESSAGE); // its Undo would end the edit
  }
}

/** Throws when the name cannot be used. */
export function saveThemeEdit() {
  const { edit } = api();
  if (!edit) return;
  const lost = api().saveEdit();
  const saved = `Saved “${byId(edit.id).name}”.`;
  if (!lost) return sayWhenSaved(edit.id, saved);
  const before = byId(edit.before.activePresetId);
  sayWhenSaved(
    edit.id,
    `${saved} Your unsaved changes to ${quoted(before)} were discarded.`,
    lost,
    `Back to ${shortName(before)}`,
  );
}

export function cancelThemeEdit() {
  const { edit } = api();
  if (!edit) return;
  const { name } = byId(edit.id);
  const lost = api().cancelEdit();
  if (lost) say(`Your changes to “${name}” were discarded.`, lost);
}

/** The changes made to a saved theme without choosing Edit. */
export function saveThemeChanges() {
  api().updatePreset();
  const { id, name } = byId(api().settings.activePresetId);
  sayWhenSaved(id, `Saved “${name}”.`);
}

export function resetTheme() {
  const discarded = api().revertPreset();
  if (discarded) say('Your changes were removed.', discarded);
}
