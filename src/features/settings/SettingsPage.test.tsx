// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Settings, SettingsPane } from '@contract/types';
import defaults from '../../../contract/settings.defaults.json';
import { AppearancePanel } from '../appearance/AppearancePanel';
vi.mock('../../ipc/commands', async (original) => ({ ...(await original<typeof import('../../ipc/commands')>()), invoke: vi.fn(async () => []) }));
const said = vi.hoisted(() => Object.assign(vi.fn(), { dismiss: vi.fn() }));
vi.mock('sonner', () => ({ toast: said }));
import { useSettings } from '../../state/settingsStore';
import { here, openSettings, useNavigationKeys } from '../../state/navigation';
import { SettingsPage, type SettingsPageProps } from './SettingsPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const keymap: SettingsPageProps['keymap'] = [
  {
    actionId: 'scroll.down',
    label: 'Scroll down',
    scope: 'reader',
    chords: ['ArrowDown'],
    defaults: ['ArrowDown'],
  },
  { actionId: 'toc.toggle', label: 'Contents', scope: 'reader', chords: ['T'], defaults: ['T'] },
  {
    actionId: 'layout.toggleFlow',
    label: 'Toggle flow',
    scope: 'reader',
    chords: ['M'],
    defaults: ['M'],
  },
];

const quit = vi.fn();
/** MainApp has the keys of every screen. */
function App(props: SettingsPageProps) {
  useNavigationKeys(quit);
  return <SettingsPage {...props} />;
}
function mount(over: Partial<SettingsPageProps> = {}) {
  const props: SettingsPageProps = {
    settings: structuredClone(defaults) as unknown as Settings,
    pane: 'keyboard',
    onPaneChange: vi.fn(),
    onPatch: vi.fn(),
    bossStatus: null,
    onBossShortcut: vi.fn().mockResolvedValue(undefined),
    onBossEnabled: vi.fn(),
    libraryDir: 'C:\\Docs\\E_Reader Library',
    onPickLibraryFolder: vi.fn(),
    onResetLibraryFolder: vi.fn(),
    appVersion: '0.1.0',
    contractVersion: '0.3.0',
    keymap,
    onRebind: vi.fn(),
    onResetBinding: vi.fn(),
    onResetAllBindings: vi.fn(),
    ...over,
  };
  act(() => root.render(<App {...props} />));
  return props;
}
const click = (el: Element | null | undefined) => act(() => void (el as HTMLElement).click());
const byLabel = (l: string) => host.querySelector(`[aria-label="${l}"]`);
const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === text);
const press = (init: KeyboardEventInit) =>
  act(
    () =>
      void window.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
      ),
  );

it('recording a chord calls onRebind with the appended chord', () => {
  const p = mount();
  click(byLabel('Add shortcut for Scroll down'));
  press({ code: 'KeyJ', ctrlKey: true });
  expect(p.onRebind).toHaveBeenCalledWith('scroll.down', ['ArrowDown', 'Ctrl+J']);
});

it('shows a conflict message and Replace frees the other action', () => {
  const p = mount();
  click(byLabel('Add shortcut for Contents'));
  press({ code: 'KeyM' });
  expect(p.onRebind).not.toHaveBeenCalled();
  expect(host.textContent).toContain('already used by “Toggle flow”');
  click(button('Replace'));
  expect(p.onRebind).toHaveBeenCalledWith('layout.toggleFlow', []);
  expect(p.onRebind).toHaveBeenCalledWith('toc.toggle', ['T', 'M']);
});

it('rejects a boss key of "B" alone and accepts Ctrl+Alt+J', () => {
  const p = mount();
  click(button('Record'));
  press({ code: 'KeyB' });
  expect(p.onBossShortcut).not.toHaveBeenCalled();
  expect(host.textContent).toContain('needs Ctrl, Alt or Shift');
  click(button('Record'));
  press({ code: 'KeyJ', ctrlKey: true, altKey: true });
  expect(p.onBossShortcut).toHaveBeenCalledWith('Ctrl+Alt+J');
});

it('shows the registration banner when the boss key is enabled but not registered', () => {
  mount({
    bossStatus: {
      enabled: true,
      shortcut: 'Ctrl+Alt+B',
      registered: false,
      error: { code: 'SHORTCUT_IN_USE', message: 'x' } as never,
    },
  });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'Another app is already using Ctrl+Alt+B',
  );
});

it('changing pane calls onPaneChange', () => {
  const p = mount({ pane: 'general' });
  click([...host.querySelectorAll('[role="tab"]')].find((t) => t.textContent === 'Scrolling'));
  expect(p.onPaneChange).toHaveBeenCalledWith('scrolling');
});

it('audits every contract default key against a reachable UI control or documented internal exception', () => {
  const internal: Record<string, string> = {
    version: 'Schema version is owned by migrations.',
    'library.storageMode':
      'The contract only permits copy in v1; Library displays this fixed value.',
  };
  const controls: Record<string, [SettingsPane | 'appearance' | 'reader', string]> = {
    activePresetId: ['reading', 'Themes'],
    presets: ['reading', 'Save as theme'],
    styleOverrides: ['appearance', 'Text size'],
    'reader.flow': ['reading', 'Reading flow'],
    'reader.pagesPerView': ['reading', 'Pages per view'],
    'layout.minSpreadWidthPx': ['reading', 'Minimum width for two pages'],
    'epub.styleOverride': ['reading', 'Publisher styles in EPUB'],
    'chrome.autoHideDelayMs': ['reading', 'Hide toolbar after'],
    'chrome.footerProgress': ['reading', 'Reading progress'],
    'chrome.pinned': ['reader', 'Keep toolbar visible'],
    'cursor.autoHideDelayMs': ['reading', 'Hide cursor after'],
    'scroll.arrowSpeed': ['scrolling', 'Speed'],
    'scroll.startRampMs': ['scrolling', 'Start ramp'],
    'scroll.acceleration': ['scrolling', 'Speed up while a key is held'],
    'scroll.accelMax': ['scrolling', 'Top speed multiplier'],
    'scroll.accelRampMs': ['scrolling', 'Time to top speed'],
    'scroll.stopDecelMs': ['scrolling', 'Stop easing'],
    'scroll.tapLines': ['scrolling', 'Lines per tap'],
    'scroll.pageOverlapLines': ['scrolling', 'Page overlap'],
    'autoscroll.speed': ['scrolling', 'Speed'],
    'autoscroll.step': ['scrolling', 'Faster / slower step'],
    'autoscroll.pauseOnBlur': ['scrolling', 'Pause when the window loses focus'],
    'txt.chapterRegex': ['txtCjk', 'Chapter heading pattern'],
    'txt.headingMaxChars': ['txtCjk', 'Longest heading'],
    'txt.fallbackChunkChars': ['txtCjk', 'Section size without chapters'],
    'txt.paragraphMode': ['txtCjk', 'Start a new paragraph at'],
    'library.folder': ['library', 'Change'],
    'library.view': ['library', 'View'],
    'library.sort': ['library', 'Sort by'],
    'library.sortDir': ['library', 'Sort direction'],
    'library.filter': ['library', 'Show'],
    'window.titleBar': ['general', 'Title bar'],
    'bossKey.enabled': ['keyboard', 'Enabled'],
    'bossKey.shortcut': ['keyboard', 'Record'],
    'stats.enabled': ['stats', 'Track reading time'],
    'stats.idleTimeoutSec': ['stats', 'Stop counting after idle'],
    keybindings: ['keyboard', 'Shortcuts'],
    'ui.settingsLastPane': ['general', 'General'],
    'ui.tocOpen': ['reader', 'Contents'],
  };
  const leaves = (value: unknown, path = ''): string[] => {
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length)
      return Object.entries(value).flatMap(([key, item]) =>
        leaves(item, path ? path + '.' + key : key),
      );
    return [path];
  };
  expect(Object.keys({ ...internal, ...controls }).sort()).toEqual(leaves(defaults).sort());
  for (const [path, [pane, label]] of Object.entries(controls)) {
    if (pane === 'reader') continue; // ReaderView integration tests exercise the Contents button and T.
    if (pane === 'appearance')
      act(() => root.render(<AppearancePanel open onClose={() => undefined} />));
    else mount({ pane });
    const text =
      host.textContent +
      [...host.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')).join(' ');
    expect(text, path + ' must have a UI editor').toContain(label);
    expect(host.querySelector('button, input, textarea'), path).not.toBeNull();
  }
});

it('shows an inline success after rebinding the boss key', async () => {
  mount();
  click(button('Record'));
  await act(async () => press({ code: 'KeyJ', ctrlKey: true, altKey: true }));
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Ctrl+Alt+J is ready.');
});
it('shows the conflict inline without leaking the backend message', async () => {
  mount({ onBossShortcut: vi.fn().mockRejectedValue({ code: 'SHORTCUT_IN_USE', message: 'raw Windows detail' }) });
  click(button('Record'));
  await act(async () => press({ code: 'KeyJ', ctrlKey: true, altKey: true }));
  expect(host.textContent).toContain('In use by another app');
  expect(host.textContent).not.toContain('raw Windows detail');
});

const alertText = () => host.querySelector('[role="alert"]')?.textContent ?? '';
const boss = (shortcut: string, enabled = true) => ({
  enabled,
  shortcut,
  registered: enabled,
  error: null,
});

it('refuses a boss key an in-app shortcut uses, or one that types text', () => {
  const p = mount();
  for (const [init, text] of [
    [{ code: 'KeyT' }, 'needs Ctrl, Alt or Shift'],
    [{ code: 'KeyT', shiftKey: true }, 'types a character'],
  ] as const) {
    click(button('Record'));
    press(init);
    expect(alertText()).toContain(text);
  }
  act(() => root.unmount());
  root = createRoot(host);
  mount({
    onBossShortcut: p.onBossShortcut,
    keymap: [{ ...keymap[0]!, chords: ['Ctrl+Comma'] }],
  });
  click(button('Record'));
  press({ code: 'Comma', ctrlKey: true });
  expect(alertText()).toContain('already used by “Scroll down”');
  expect(p.onBossShortcut).not.toHaveBeenCalled();
});

it('refuses the boss key for an action while it is on, and points out an existing clash', () => {
  let p = mount({ bossStatus: boss('Ctrl+Alt+B') });
  click(byLabel('Add shortcut for Contents'));
  press({ code: 'KeyB', ctrlKey: true, altKey: true });
  expect(p.onRebind).not.toHaveBeenCalled();
  expect(alertText()).toContain('is your boss key');
  p = mount({ bossStatus: boss('Ctrl+Alt+B', false) });
  click(byLabel('Add shortcut for Contents'));
  press({ code: 'KeyB', ctrlKey: true, altKey: true });
  expect(p.onRebind).toHaveBeenCalledWith('toc.toggle', ['T', 'Ctrl+Alt+B']);
  mount({ bossStatus: boss('T') });
  expect(alertText()).toContain('also used by “Contents”');
});

it('Tab and Shift+Tab leave recording instead of being recorded', () => {
  const p = mount();
  click(byLabel('Add shortcut for Contents'));
  const tab = new KeyboardEvent('keydown', { code: 'Tab', bubbles: true, cancelable: true });
  act(() => void window.dispatchEvent(tab));
  expect(tab.defaultPrevented).toBe(false); // focus moves on
  expect(host.textContent).not.toContain('Press a shortcut');
  expect(p.onRebind).not.toHaveBeenCalled();
});

it('resetting an action asks before taking its default back from another', () => {
  const p = mount({
    keymap: [
      { ...keymap[0]!, chords: ['ArrowDown', 'T'] },
      { ...keymap[1]!, chords: [] },
    ],
  });
  click(byLabel('Reset Contents'));
  expect(p.onResetBinding).not.toHaveBeenCalled();
  expect(alertText()).toContain('T is now used by “Scroll down”');
  click(button('Replace'));
  expect(p.onRebind).toHaveBeenCalledWith('scroll.down', ['ArrowDown']);
  expect(p.onResetBinding).toHaveBeenCalledWith('toc.toggle');
});

it('keeps focus in the row while recording and after removing a shortcut', () => {
  mount();
  const record = byLabel('Add shortcut for Contents') as HTMLElement;
  record.focus();
  click(record);
  expect(document.activeElement?.textContent).toBe('Cancel');
  press({ code: 'Escape' });
  click(byLabel('Remove T from Contents'));
  expect(document.activeElement).toBe(byLabel('Add shortcut for Contents'));
});

it('shows a refused chapter pattern beside its field, keeps the text, and lets Escape drop a draft', async () => {
  const p = mount({ pane: 'txtCjk', refusedRegex: '^(' });
  const field = () => host.querySelector('textarea')!;
  expect(field().value).toBe('^(');
  expect(field().getAttribute('aria-invalid')).toBe('true');
  expect(alertText()).toContain('not valid');
  const type = (value: string) =>
    act(async () => {
      field().focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
  await type('^X');
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  await act(async () => void field().dispatchEvent(escape));
  expect(escape.defaultPrevented).toBe(true);
  expect(field().value).toBe('^(');
  await type('^X');
  await act(async () => field().blur());
  expect(p.onPatch).toHaveBeenCalledExactlyOnceWith({ txt: { chapterRegex: '^X' } });
});

it('shows delays in seconds and stores milliseconds', async () => {
  const p = mount({ pane: 'reading' });
  const field = byLabel('Hide toolbar after (s) value') as HTMLInputElement;
  expect(field.value).toBe('2');
  await act(async () => {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '3.5');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.blur();
  });
  expect(p.onPatch).toHaveBeenCalledWith({ chrome: { autoHideDelayMs: 3500 } });
});

it('resetting a shortcut or all of them leaves focus on a Record button', () => {
  mount({ keymap: [{ ...keymap[0]!, chords: ['J'] }, keymap[1]!] });
  const reset = byLabel('Reset Scroll down') as HTMLElement;
  reset.focus();
  click(reset); // the chip's own button comes first in the row, and goes with the chip
  expect(document.activeElement).toBe(byLabel('Add shortcut for Scroll down'));
  const all = button('Reset all to defaults')!;
  all.focus();
  click(all);
  expect(document.activeElement).toBe(byLabel('Add shortcut for Scroll down'));
});

it('names and frees every action an app-wide shortcut clashes with', () => {
  const rows: SettingsPageProps['keymap'] = [
    { actionId: 'search.open', label: 'Find in book', scope: 'reader', chords: ['Ctrl+F'], defaults: ['Ctrl+F'] },
    { actionId: 'library.search', label: 'Search', scope: 'library', chords: ['Ctrl+F', 'S'], defaults: ['Ctrl+F'] },
    { actionId: 'settings.open', label: 'Open or close settings', scope: 'app', chords: [], defaults: ['Ctrl+F'] },
  ];
  const p = mount({ keymap: rows });
  const freed = () => {
    expect(p.onRebind).toHaveBeenCalledWith('search.open', []);
    expect(p.onRebind).toHaveBeenCalledWith('library.search', ['S']);
    vi.mocked(p.onRebind).mockClear();
  };
  click(byLabel('Add shortcut for Open or close settings'));
  press({ code: 'KeyF', ctrlKey: true });
  expect(alertText()).toContain('already used by “Find in book” and “Search”');
  click(button('Replace'));
  expect(p.onRebind).toHaveBeenCalledWith('settings.open', ['Ctrl+F']);
  freed();
  click(byLabel('Reset Open or close settings'));
  expect(alertText()).toContain('now used by “Find in book” and “Search”');
  click(button('Replace'));
  expect(p.onResetBinding).toHaveBeenCalledWith('settings.open');
  freed();
});

it('the preview ends on whole lines and shows both fonts at every size', () => {
  const sample = (size: number, lineHeight: number) => {
    act(() => useSettings.getState().patchStyle({ font: { size }, text: { lineHeight } }));
    mount({ pane: 'reading' });
    const box = host.querySelector<HTMLElement>('[aria-label="Preview of the reading page"]')!;
    return [box.dataset.stacked, ...[...box.querySelectorAll('p')].map((p) => p.style.maxHeight)];
  };
  expect(sample(20, 1.6)).toEqual(['true', '3lh', '1lh']);
  expect(sample(40, 1.6)).toEqual(['false', '2lh', '2lh']);
  expect(sample(72, 3)).toEqual(['false', '1lh', '1lh']);
  act(() => void useSettings.getState().revertPreset());
});

it('with two pages the reading flow cannot be chosen, and says why', () => {
  const settings = structuredClone(defaults) as unknown as Settings;
  settings.reader.pagesPerView = 2;
  const p = mount({ pane: 'reading', settings });
  const group = host.querySelector('[aria-label="Reading flow"]')!;
  expect(document.getElementById(group.getAttribute('aria-describedby')!)?.textContent).toMatch(/Two pages always turn like a book/);
  const options = [...group.querySelectorAll('button')];
  expect(options.map((b) => [b.disabled, b.getAttribute('aria-pressed')])).toEqual([[true, 'false'], [true, 'true']]);
  click(options[0]);
  expect(p.onPatch).not.toHaveBeenCalled();
});

it('a saved theme is edited here too: its colours stand in the place of the themes', () => {
  mount({ pane: 'reading' });
  const api = useSettings.getState();
  let id = '';
  act(() => void (id = api.saveAsPreset('Forest')));
  click(button('Edit theme…'));
  expect(useSettings.getState().edit?.id).toBe(id);
  expect(byLabel('Themes')).toBeNull();
  expect(document.activeElement).toBe(host.querySelector('[aria-label="Edit theme"] input'));
  expect(byLabel('Background')).not.toBeNull();
  expect(host.textContent).toContain('The edit stays open until you save or cancel it.');
  click(button('Cancel'));
  expect(byLabel('Themes')).not.toBeNull();
  expect(byLabel('Background')).toBeNull();
  act(() => void api.deletePreset(id));
});

it('whatever else the reader turns to ends recording', () => {
  mount();
  const recording = () => host.querySelector('[data-recording]');
  const start = () => click(byLabel('Add shortcut for Contents'));
  const down = (at: Element) =>
    act(() => void at.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })));
  start();
  down(recording()!.querySelector('button')!); // a control of its own row
  expect(recording()).not.toBeNull();
  down(byLabel('Add shortcut for Scroll down')!);
  expect(recording()).toBeNull();
  start();
  act(() => void window.dispatchEvent(new Event('blur')));
  expect(recording()).toBeNull();
});

it('Escape answers a question with Cancel, wherever the focus is', () => {
  openSettings();
  const p = mount();
  click(byLabel('Add shortcut for Contents'));
  press({ code: 'KeyM' });
  (document.activeElement as HTMLElement).blur();
  press({ code: 'Escape' });
  expect(button('Replace')).toBeUndefined();
  expect(document.activeElement).toBe(byLabel('Add shortcut for Contents'));
  expect(p.onRebind).not.toHaveBeenCalled();
  expect(here()).toBe('settings');
  act(() => void window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape' })));
  press({ code: 'Escape' }); // the next one leaves
  expect(here()).toBe('library');
});

it('resetting an own chapter pattern can be taken back; the default says nothing', () => {
  const settings = structuredClone(defaults) as unknown as Settings;
  mount({ pane: 'txtCjk', settings });
  click(button('Reset to default'));
  expect(said).not.toHaveBeenCalled();
  settings.txt.chapterRegex = '^Scene';
  const p = mount({ pane: 'txtCjk', settings: { ...settings } });
  click(button('Reset to default'));
  expect(said).toHaveBeenCalledExactlyOnceWith('Pattern reset', expect.anything());
  act(() => said.mock.lastCall![1].action.onClick());
  expect(p.onPatch).toHaveBeenLastCalledWith({ txt: { chapterRegex: '^Scene' } });
});
