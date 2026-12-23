// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Settings } from '@contract/types';
import defaults from '../../../contract/settings.defaults.json';

const ipc = vi.hoisted(() => ({ invoke: vi.fn() }));
const said = vi.hoisted(() => Object.assign(vi.fn(), { dismiss: vi.fn() }));
vi.mock('sonner', () => ({ toast: said, Toaster: () => null }));
vi.mock('../../ipc/commands', () => ({ invoke: ipc.invoke }));

import { useSettings } from '../../state/settingsStore';
import { WindowShell } from '../../app/WindowShell';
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
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Theme name"]')!;
  expect(input.value).toBe('Dark (custom)'); // RS-08
  await type(input, '');
  await act(async () => submit().click());
  expect(document.body.textContent).toContain('Enter a name.');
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

const byText = (text: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === text)!;
const clickText = (text: string) => act(async () => byText(text).click());
const frame = () => act(async () => void (await new Promise((r) => requestAnimationFrame(r))));
const nameInput = () => q('[aria-label="Edit theme"] input') as HTMLInputElement;
/** Opens the menu of "Mine" and presses Edit… there. */
const editMine = async () => {
  const more = q('button[aria-label="Mine options"]')!;
  more.focus();
  await act(async () => more.click());
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.map((i) => i.textContent)).toEqual(['Edit…', 'Rename…', 'Delete']);
  await act(async () => items[0]!.click());
};
const state = () => useSettings.getState();

it('Edit… in the menu of a saved theme opens its name and its colours; Cancel leads back', async () => {
  await act(async () => state().patchStyle({ font: { size: 26 } }));
  await editMine();
  expect(state().settings.activePresetId).toBe('custom.a');
  expect(document.activeElement).toBe(nameInput());
  expect(nameInput().value).toBe('Mine');
  expect(host.querySelector('section')?.getAttribute('aria-label')).toBe('Colours');
  expect(said.mock.lastCall?.[0]).toBe(
    'Editing “Mine”. Your unsaved changes to Dark come back if you cancel before closing Folio.',
  );
  await act(async () => state().patchStyle({ colors: { background: '#112233' } }));
  byText('Cancel').focus();
  await clickText('Cancel');
  await frame();
  expect(state().settings.activePresetId).toBe('builtin.dark');
  expect(state().settings.styleOverrides).toEqual({ font: { size: 26 } });
  expect(said.mock.lastCall?.[0]).toBe('Your changes to “Mine” were discarded.');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Mine options');
  await act(async () => state().revertPreset());
});

it('an edit saves with Enter in the name, once the name is free; Escape drops the typed name first', async () => {
  await editMine();
  await type(nameInput(), 'Sepia');
  expect(await press(nameInput(), 'Enter')).toBe(true);
  expect(q('[role="alert"]')?.textContent).toContain('already exists');
  expect(document.activeElement).toBe(nameInput());
  expect(await press(nameInput(), 'Escape')).toBe(true);
  expect(nameInput().value).toBe('Mine');
  expect(q('[role="alert"]')).toBeNull();
  expect(await press(nameInput(), 'Escape')).toBe(false); // the panel's
  await act(async () => state().patchStyle({ font: { size: 33 } }));
  await type(nameInput(), 'Large');
  await press(nameInput(), 'Enter');
  await frame();
  expect(state().edit).toBeNull();
  expect(state().settings.presets[0]).toMatchObject({ name: 'Large', style: { font: { size: 33 } } });
  expect(state().isModified()).toBe(false);
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Large');
});

it('a panel closed and opened again still has the edit, and leaves the focus alone', async () => {
  await editMine();
  await type(nameInput(), 'Later');
  (document.activeElement as HTMLElement).blur();
  await act(async () => root.render(<AppearancePanel open={false} onClose={() => undefined} />));
  await act(async () => root.render(<AppearancePanel open onClose={() => undefined} />));
  expect(nameInput().value).toBe('Later');
  expect(document.activeElement).toBe(document.body);
  await act(async () => void state().cancelEdit());
});

it('a change to a saved theme says so, and offers to save it there or as a new theme', async () => {
  const bar = () => q('[aria-label="Current theme"]')!;
  await act(async () => q('button[aria-label="Mine"]')!.click());
  expect(bar().textContent).toBe('MineEdit theme…Save as new…');
  await act(async () => state().patchStyle({ font: { size: 33 } }));
  expect(bar().textContent).toBe('MineUnsaved changesSave changesSave as new…Reset changes');
  await act(async () => q('button[aria-label="Mine"]')!.click()); // already in use: nothing is lost
  expect(state().effectiveStyle.font.size).toBe(33);
  await clickText('Save as new…');
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  expect(input.value).toBe('Mine 2');
  await press(input, 'Enter');
  expect(state().settings.presets.map((p) => [p.name, p.style.font.size])).toEqual([
    ['Mine', 20],
    ['Mine 2', 33],
  ]);
  await act(async () => state().patchStyle({ font: { size: 34 } }));
  byText('Save changes').focus();
  await clickText('Save changes');
  await frame();
  expect(state().settings.presets[1]!.style.font.size).toBe(34);
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Mine 2');
  await act(async () => q('button[aria-label="Dark"]')!.click());
});

it('says when the text is hard to read on its background, and only then', async () => {
  await editMine();
  const note = () => q('section[aria-label="Colours"] [role="status"]')!.textContent;
  expect(note()).toBe('');
  await act(async () =>
    state().patchStyle({ colors: { background: '#FFFFFF', text: '#777777' } }), // 4.48:1
  );
  expect(note()).toContain('4.4:1');
  await act(async () => state().patchStyle({ colors: { text: '#767676', accent: '#FFFFFE' } })); // 4.54:1
  expect(note()).toBe('');
  const links = q('section[aria-label="Colours"]')!.querySelectorAll('[role="status"]')[1]!;
  expect(links.textContent).toContain('Links are hard to see on this background.');
  await act(async () => state().patchStyle({ colors: { accent: '#8A4B14' } }));
  expect(links.textContent).toBe('');
  await act(async () => void state().cancelEdit());
});

it('an edit takes the message of an earlier step away: its Undo would end the edit', async () => {
  await act(async () => q('button[aria-label="Mine"]')!.click());
  await act(async () => state().patchStyle({ colors: { background: '#FFFFFF' } }));
  await act(async () => q('button[aria-label="Dark"]')!.click());
  said.dismiss.mockClear();
  await editMine();
  expect(said.dismiss).toHaveBeenCalledWith(said.mock.lastCall![1].id);
  expect(state().edit?.id).toBe('custom.a');
  await act(async () => void state().cancelEdit());
});

it('a colour typed wrong is not saved over: the edit goes on, at that field', async () => {
  await editMine();
  const field = q('input[aria-label="Background"]') as HTMLInputElement;
  field.focus();
  await type(field, '#12');
  byText('Save changes').focus(); // as a press does: the field is left first
  await act(async () => undefined);
  await clickText('Save changes');
  expect(state().edit?.id).toBe('custom.a');
  expect(document.activeElement).toBe(field);
  expect(q('[role="alert"]')?.textContent).toContain('valid hex colour');
  await type(field, '#112233');
  await press(field, 'Enter');
  await clickText('Save changes');
  expect(state().edit).toBeNull();
  expect(state().settings.presets[0]!.style.colors.background).toBe('#112233');
  await act(async () => q('button[aria-label="Dark"]')!.click());
});

it('the second click of a double-click does not press the button that has come into its place', async () => {
  await act(async () => root.render(<WindowShell><AppearancePanel open onClose={() => undefined} /></WindowShell>));
  const click = (text: string, detail: number) =>
    act(async () => {
      for (const type of ['mousedown', 'mouseup', 'click'])
        byText(text).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail }));
    });
  await editMine();
  await click('Save changes', 1);
  await click('Edit theme…', 2);
  expect(state().edit).toBeNull();
  await click('Save as new…', 2);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await click('Edit theme…', 1);
  expect(state().edit).not.toBeNull();
  await click('Cancel', 1);
  await act(async () => q('button[aria-label="Dark"]')!.click());
});

it('the first click in a number field selects the value, the next one places the caret', async () => {
  const input = q('input[aria-label="Text size value"]') as HTMLInputElement;
  const click = (caret: number) =>
    act(async () => {
      input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      input.focus();
      input.setSelectionRange(caret, caret); // where the browser puts it
      input.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
  await click(1);
  expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe(input.value);
  await click(1);
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 1]);
});

it('a colour typed wrong goes with a reset or another theme, not with any other change', async () => {
  await act(async () => state().selectPreset('builtin.dark'));
  if (!q('input[aria-label="Background"]')) await clickText('Custom colours');
  const field = () => q('input[aria-label="Background"]') as HTMLInputElement;
  const wrong = async () => {
    await act(async () => field().focus());
    await type(field(), '12zz');
    await press(field(), 'Enter');
    expect(field().getAttribute('aria-invalid')).toBe('true');
  };
  const gone = () => {
    expect(field().value).toMatch(/^#[0-9A-F]{6}$/i);
    expect(field().getAttribute('aria-invalid')).not.toBe('true');
  };
  await wrong();
  await act(async () => state().patchStyle({ font: { size: 31 } }));
  expect(field().value).toBe('12zz');
  await act(async () => state().revertPreset()); // the background was never another one
  gone();
  await wrong();
  await act(async () => state().selectPreset('builtin.sepia'));
  gone();
  await act(async () => state().patchStyle({ colors: { background: '#FFFFFF' } }));
  await wrong();
  await act(async () => state().resetStyleKey('colors.background'));
  gone();
  await act(async () => state().selectPreset('builtin.dark'));
});

it('what unfolds is brought into view', async () => {
  const seen = vi.fn();
  Element.prototype.scrollIntoView = seen;
  if (q('input[aria-label="Background"]')) await clickText('Custom colours');
  seen.mockClear();
  await clickText('Custom colours');
  expect(seen.mock.contexts.at(-1)).toBe(q('section[aria-label="Custom colours"]'));
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});
