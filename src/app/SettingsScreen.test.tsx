// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Settings, SettingsPatch } from '@contract/types';
import defaults from '../../contract/settings.defaults.json';
import { mergePatch } from '../state/appearance';
import { flushSettings, useSettings } from '../state/settingsStore';
import { useSettingsNotice } from '../state/settingsNotice';
import { SettingsScreen } from './SettingsScreen';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: mocks.toast, Toaster: () => null }));
vi.mock('../ipc/commands', async (original) => ({
  ...(await original<typeof import('../ipc/commands')>()),
  invoke: mocks.invoke,
}));
vi.mock('../ui/TitleBar', () => ({ TitleBar: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let disk: Settings;
let broken = false;

/** The part of the app that matters here: the view behind is inert while Settings is open. */
function App({ reader, open }: { reader: boolean; open: boolean }) {
  useSettingsNotice(!open);
  return (
    <>
      <div inert={open || undefined}>
        <button type="button">Reading stats</button>
        {reader ? <div data-reading-surface="" tabIndex={-1} /> : null}
      </div>
      {open ? (
        <SettingsScreen
          onBack={() => undefined}
          bossStatus={null}
          onBossStatus={() => undefined}
          info={null}
        />
      ) : null}
    </>
  );
}
beforeEach(async () => {
  vi.clearAllMocks();
  broken = false;
  disk = structuredClone(defaults) as Settings;
  disk.ui.settingsLastPane = 'txtCjk';
  mocks.invoke.mockImplementation(async (command: string, args: { patch: SettingsPatch }) => {
    if (command === 'settings_get') return structuredClone(disk);
    if (command !== 'settings_patch') return [];
    if (broken) throw { code: 'IO_ERROR', message: 'disk full' };
    if (args.patch.txt?.chapterRegex === '^((')
      throw {
        code: 'SETTINGS_INVALID',
        message: 'x',
        details: { issues: [{ path: 'txt.chapterRegex', message: 'x' }] },
      };
    disk = mergePatch(disk, args.patch);
    disk.styleOverrides ??= {};
    return structuredClone(disk);
  });
  useSettings.setState({ loaded: false });
  await useSettings.getState().load();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  broken = false;
  await act(async () => useSettings.getState().patch({ txt: { chapterRegex: null } }));
  await act(async () => flushSettings());
  act(() => root.unmount());
  host.remove();
});
let reader = false;
const toggle = (open: boolean) => act(async () => root.render(<App reader={reader} open={open} />));
const mount = (inReader = false) => {
  reader = inReader;
  return toggle(false);
};
const commitPattern = (value: string) =>
  act(async () => {
    const field = host.querySelector('textarea')!;
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.blur();
  });
const errors = () => mocks.toast.error.mock.calls;

it('closing gives focus back to the control it was opened from', async () => {
  await mount();
  const from = host.querySelector('button')!;
  from.focus();
  await toggle(true);
  expect(document.activeElement).not.toBe(from);
  await toggle(false);
  expect(document.activeElement).toBe(from);
});

it('in the reader, focus goes to the text when that control is gone', async () => {
  await mount(true);
  const gone = document.createElement('button');
  document.body.append(gone);
  gone.focus();
  await toggle(true);
  gone.remove();
  await toggle(false);
  expect(document.activeElement).toBe(host.querySelector('[data-reading-surface]'));
});

it('a refused pattern already shown in Settings needs no toast; one that was not gets it once', async () => {
  await mount();
  await toggle(true);
  await commitPattern('^((');
  await act(async () => flushSettings());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('not valid');
  await toggle(false);
  await toggle(true);
  await toggle(false);
  expect(errors()).toEqual([]);
  await toggle(true);
  await commitPattern('^x$');
  await act(async () => flushSettings());
  await commitPattern('^((');
  await toggle(false); // left before the answer came
  expect(new Set(errors().map(([, options]) => options.id))).toEqual(new Set(['settings-save']));
  expect(errors().at(-1)![0]).toContain('chapter heading pattern');
  mocks.toast.dismiss.mockClear();
  await toggle(true);
  expect(mocks.toast.dismiss).toHaveBeenCalledWith('settings-save'); // shown beside the field again
});

it('reports a background write that fails, once, and takes it back when the change is saved', async () => {
  await mount();
  broken = true;
  const flush = () => act(async () => flushSettings().catch(() => undefined));
  useSettings.getState().patchStyle({ font: { size: 27 } });
  await flush();
  await flush();
  expect(errors()).toHaveLength(1);
  expect(errors()[0]![0]).toContain('could not be saved');
  broken = false;
  mocks.toast.dismiss.mockClear();
  await flush();
  expect(disk.styleOverrides.font?.size).toBe(27);
  await vi.waitFor(() => expect(mocks.toast.dismiss).toHaveBeenCalledWith('settings-save'));
});

it('a change that fails at once like the one before keeps its notice: nothing dismisses it', async () => {
  await mount();
  broken = true;
  for (const size of [27, 28]) {
    useSettings.getState().patchStyle({ font: { size } });
    await act(async () => flushSettings().catch(() => undefined));
  }
  await new Promise((r) => setTimeout(r, 600));
  expect(errors()).toHaveLength(2);
  expect(mocks.toast.dismiss).not.toHaveBeenCalled();
  broken = false;
  await act(async () => flushSettings());
});
