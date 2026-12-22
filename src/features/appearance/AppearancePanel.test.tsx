// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Settings } from '@contract/types';
import defaults from '../../../contract/settings.defaults.json';

const ipc = vi.hoisted(() => ({ invoke: vi.fn() }));
const said = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: said, Toaster: () => null }));
vi.mock('../../ipc/commands', () => ({ invoke: ipc.invoke }));

import { useSettings } from '../../state/settingsStore';
import { AppearancePanel } from './AppearancePanel';
import { filterFonts } from './fontFilter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const realActions = { ...useSettings.getState() };

beforeEach(async () => {
  useSettings.setState({
    patchStyle: realActions.patchStyle,
    selectPreset: realActions.selectPreset,
  });
  ipc.invoke.mockReset();
  // Writes stay in flight: these tests are about the panel, not the store's round trip.
  ipc.invoke.mockImplementation((command: string) =>
    command === 'fonts_list' ? Promise.resolve([]) : new Promise(() => undefined),
  );
  const base = structuredClone(defaults) as Settings;
  base.presets = [
    {
      id: 'custom.a',
      name: 'Mine',
      builtIn: false,
      style: structuredClone(useSettings.getState().effectiveStyle),
      updatedAt: 1,
    },
  ];
  useSettings.setState({
    settings: base,
    presetsList: [...useSettings.getState().presetsList.filter((p) => p.builtIn), ...base.presets],
    effectiveStyle: useSettings.getState().effectiveStyle,
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<AppearancePanel open onClose={() => undefined} />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const q = (sel: string) => host.querySelector<HTMLElement>(sel);

it('renders all sections in order', () => {
  const titles = [...host.querySelectorAll('section')].map((s) => s.getAttribute('aria-label'));
  expect(titles).toEqual([
    'Theme',
    'Text',
    'Spacing',
    'Page layout',
    'Chinese, Japanese and Korean',
    'Custom colours',
  ]);
  // Text size is the first control after the themes.
  expect(q('section[aria-label="Text"] input')?.getAttribute('aria-label')).toBe('Text size');
});

it('a numeric field commit calls patchStyle with the clamped value', async () => {
  const patchStyle = vi.fn();
  useSettings.setState({ patchStyle });
  const input = q('input[aria-label="Text size value"]') as HTMLInputElement;
  await act(async () => {
    input.focus();
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, '500');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.blur();
  });
  expect(patchStyle).toHaveBeenCalledWith({ font: { size: 72 } });
});

it('the reset dot follows isOverridden', async () => {
  expect(q('button[aria-label="Reset Text size"]')).toBeNull();
  await act(async () => useSettings.getState().patchStyle({ font: { size: 30 } }));
  expect(q('button[aria-label="Reset Text size"]')).not.toBeNull();
  await act(async () => useSettings.getState().resetStyleKey('font.size'));
  expect(q('button[aria-label="Reset Text size"]')).toBeNull();
});

it('clicking a theme card calls selectPreset', async () => {
  const selectPreset = vi.fn();
  useSettings.setState({ selectPreset });
  const sepia = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Sepia')!;
  await act(async () => sepia.click());
  expect(selectPreset).toHaveBeenCalledWith('builtin.sepia');
});

it('built-in themes have no options menu; custom ones do', () => {
  expect(q('button[aria-label="Dark options"]')).toBeNull();
  expect(q('button[aria-label="Sepia options"]')).toBeNull();
  expect(q('button[aria-label="Mine options"]')).not.toBeNull();
});

it('font filter matches localized names and CJK-only', () => {
  const fonts = [
    { family: 'Microsoft YaHei', localizedFamilies: ['微软雅黑'], cjk: true, weights: [400] },
    { family: 'Sitka Text', localizedFamilies: [], cjk: false, weights: [400] },
  ];
  expect(filterFonts(fonts, '雅黑', false).map((f) => f.family)).toEqual(['Microsoft YaHei']);
  expect(filterFonts(fonts, '', true)).toHaveLength(1);
  expect(filterFonts(fonts, 'sitka', false)).toHaveLength(1);
});

it('validates empty and duplicate names in the theme dialog', async () => {
  const save = [...host.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith('Save as theme'),
  )!;
  await act(async () => save.click());
  const submit = () =>
    [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Save')!;
  await act(async () => submit().click());
  expect(document.body.textContent).toContain('Enter a name.');
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Theme name"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      ' dark ',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => submit().click());
  expect(document.body.textContent).toContain('A theme with this name already exists');
});

it('commits picker changes live and describes invalid typed hex', async () => {
  const patchStyle = vi.fn();
  useSettings.setState({ patchStyle });
  expect(q('input[aria-label="Background picker"]')).toBeNull(); // folded away at first
  const fold = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Custom colours')!;
  expect(fold.getAttribute('aria-expanded')).toBe('false');
  await act(async () => fold.click());
  const picker = q('input[aria-label="Background picker"]') as HTMLInputElement;
  expect(picker.type).toBe('color');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      picker,
      '#112233',
    );
    picker.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(patchStyle).toHaveBeenCalledWith({ colors: { background: '#112233' } });
  const hex = q('input[aria-label="Background"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(hex, 'wrong');
    hex.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () =>
    hex.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
  );
  expect(hex.getAttribute('aria-invalid')).toBe('true');
  expect(document.getElementById(hex.getAttribute('aria-describedby')!)?.textContent).toContain(
    'valid hex colour',
  );
  expect(hex.value).toBe('wrong');
});

const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const press = async (el: Element, key: string) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  await act(async () => void el.dispatchEvent(e));
  return e.defaultPrevented;
};

it('Escape drops a typed number for good, and only then is the panel’s', async () => {
  const size = () => q('input[aria-label="Text size value"]') as HTMLInputElement;
  const patchStyle = vi.fn();
  useSettings.setState({ patchStyle });
  await type(size(), '44');
  expect(await press(size(), 'Escape')).toBe(true); // used up by the field
  expect(size().value).toBe('20');
  expect(document.activeElement).toBe(size());
  expect(await press(size(), 'Escape')).toBe(false); // nothing to drop: the panel may close
  await act(async () => size().blur());
  expect(patchStyle).not.toHaveBeenCalled();
  await type(size(), '');
  await act(async () => size().blur());
  expect(size().value).toBe('20'); // never left empty
});

it('the size buttons step by 1 px and stop at the limits', async () => {
  const larger = q('button[aria-label="Larger text"]')!;
  await act(async () => larger.click());
  expect(useSettings.getState().effectiveStyle.font.size).toBe(21);
  await act(async () => useSettings.getState().patchStyle({ font: { size: 72 } }));
  expect(larger.getAttribute('aria-disabled')).toBe('true');
  await act(async () => larger.click());
  expect(useSettings.getState().effectiveStyle.font.size).toBe(72);
  await act(async () => useSettings.getState().resetStyleKey('font.size'));
});

it('a pressed reset dot hands focus to its control', async () => {
  await act(async () => useSettings.getState().patchStyle({ text: { lineHeight: 2 } }));
  const dot = q('button[aria-label="Reset Line height"]')!;
  dot.focus();
  await act(async () => dot.click());
  expect(q('button[aria-label="Reset Line height"]')).toBeNull();
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Line height');
});

it('Enter in the name dialog saves once: the press does not reach the button focus returns to', async () => {
  const save = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Save as theme…')!;
  await act(async () => save.click());
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Theme name"]')!;
  await type(input, 'Evening');
  expect(await press(input, 'Enter')).toBe(true);
  expect(useSettings.getState().settings.presets.map((p) => p.name)).toContain('Evening');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('Enter in an emptied number field brings the value back and keeps focus in the field', async () => {
  const size = () => q('input[aria-label="Text size value"]') as HTMLInputElement;
  await type(size(), '');
  await press(size(), 'Enter');
  expect(size().value).toBe('20');
  expect(document.activeElement).toBe(size());
});

it('says what a theme switch removed: only the colours, or everything', async () => {
  const pick = (name: string) => act(async () => q(`button[aria-label="${name}"]`)!.click());
  await act(async () =>
    useSettings.getState().patchStyle({ font: { size: 26 }, colors: { background: '#112233' } }),
  );
  await pick('Light');
  expect(said.mock.lastCall?.[0]).toBe('Switched to Light. Your custom colours were removed.');
  await pick('Mine');
  expect(said.mock.lastCall?.[0]).toBe('Switched to Mine. Your unsaved changes were discarded.');
  await pick('Dark');
});
