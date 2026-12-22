import { beforeEach, expect, it, vi } from 'vitest';
import type { Preset, Settings, SettingsPatch } from '@contract/types';
import defaults from '../../../contract/settings.defaults.json';
import { mergePatch } from '../../state/appearance';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: Object.assign(vi.fn(), { dismiss: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: mocks.toast, Toaster: () => null }));
vi.mock('../../ipc/commands', () => ({ invoke: mocks.invoke }));

import { BUILTIN_PRESETS } from '../../engine/style/readingStyle';
import { useSettings } from '../../state/settingsStore';
import {
  nameProblem,
  saveThemeChanges,
  saveThemeEdit,
  selectTheme,
  startThemeEdit,
  suggestedName,
} from './themeActions';

const own = (name: string): Preset => ({ ...BUILTIN_PRESETS[0]!, id: name, name, builtIn: false });
const night = BUILTIN_PRESETS.find((p) => p.id === 'builtin.night')!;

it('suggests a name that is free and never too long', () => {
  expect(suggestedName(night, BUILTIN_PRESETS)).toBe('Night (custom)');
  expect(suggestedName(night, [own('night (custom)')])).toBe('Night (custom 2)');
  expect(suggestedName(own('Evening'), [own('Evening')])).toBe('Evening 2');
  expect(suggestedName(own('Evening 2'), [own('Evening'), own('Evening 2')])).toBe('Evening 3');
  const long = suggestedName(own('😀'.repeat(60)), []);
  expect([...long]).toHaveLength(60);
  expect(long.endsWith('😀 2')).toBe(true);
});

it('names what is wrong with a name', () => {
  expect(nameProblem('  ', [])).toBe('Enter a name.');
  expect(nameProblem(' evening ', [own('Evening')])).toContain('already exists');
  expect(nameProblem('Evening', [own('Evening')], 'Evening')).toBe('');
});

const api = () => useSettings.getState();
const preset = (id: string) => api().presetsList.find((p) => p.id === id)!;
const said = () => mocks.toast.mock.calls.map(([text]) => text as string);
let disk: Settings;
let failure: { code: string; message: string } | null;

beforeEach(async () => {
  failure = null;
  disk = { ...structuredClone(defaults), presets: [own('Evening'), own('Paper')] } as Settings;
  mocks.invoke.mockImplementation(async (command: string, args: { patch: SettingsPatch }) => {
    if (command === 'settings_patch') {
      if (failure) throw failure;
      disk = mergePatch(disk, args.patch);
      disk.styleOverrides ??= {};
    }
    return structuredClone(disk);
  });
  await api().load();
  await api()
    .flush()
    .catch(() => undefined);
  useSettings.setState({ edit: null });
  api().replace(structuredClone(disk));
  mocks.toast.mockClear();
});

it('says that a theme is saved only once it is stored', async () => {
  startThemeEdit(preset('Evening'));
  api().setEditName('Forest');
  saveThemeEdit();
  expect(said()).toEqual([]);
  await vi.waitFor(() => expect(said()).toEqual(['Saved “Forest”.']));
  expect(disk.presets[0]!.name).toBe('Forest');
});

it('a save that fails or is refused is never called saved', async () => {
  for (const code of ['IO_ERROR', 'SETTINGS_INVALID']) {
    api().selectPreset('Evening');
    await api().flush();
    api().patchStyle({ font: { size: code === 'IO_ERROR' ? 33 : 34 } });
    failure = { code, message: 'x' };
    saveThemeChanges();
    await new Promise((r) => setTimeout(r));
    await api()
      .flush()
      .catch(() => undefined);
    expect(said()).toEqual([]);
    failure = null;
    await api().flush();
  }
});

it('Undo that ends an edit says so and offers the edit back', () => {
  api().selectPreset('Paper');
  api().patchStyle({ colors: { background: '#FFFFFF' } });
  selectTheme(preset('builtin.dark'));
  const undo = () => {
    const [, options] = mocks.toast.mock.lastCall as [
      string,
      { action: { onClick(e: { preventDefault(): void }): void } },
    ];
    const event = { preventDefault: vi.fn() };
    options.action.onClick(event);
    return event.preventDefault;
  };
  api().startEdit('Evening');
  api().patchStyle({ colors: { text: '#FF0000' } });
  expect(undo()).toHaveBeenCalled(); // the message is not closed by the press
  expect(api().settings.activePresetId).toBe('Paper');
  expect(said().at(-1)).toBe('You are no longer editing “Evening”.');
  undo();
  expect(api().edit?.id).toBe('Evening');
  api().cancelEdit();
});
