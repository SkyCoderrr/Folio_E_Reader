// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { overlays } from '../../../state/overlayStore';
import { useSettings } from '../../../state/settingsStore';
import { addScreen } from '../../../ui/focusHome';
import type { ReferenceShelf } from '../../passages/reference';
import { CLOSED, ReaderPanels, type PanelsState } from './panels';
import type { ReaderSearch } from './readerSearch';

let state: PanelsState;
let panels: ReaderPanels;
let text: HTMLElement;
let field: HTMLElement;
let leaveScreen: () => void;
const search = { show: vi.fn(), keepCurrent: vi.fn(), closed: vi.fn(), searchBook: vi.fn(), searchEarlier: vi.fn() };
const before = useSettings.getState().settings;
const remembered = () => useSettings.getState().settings.ui.tocOpen;
const shown = () => (state.sidebar.open ? state.sidebar.tab : null);
const resize = (width: number) => {
  window.innerWidth = width;
  panels.resized();
};
const press = () => overlays.press({ button: 0, shiftKey: false, touch: false, x: 0, y: 0, consumed: false });

beforeEach(() => {
  window.innerWidth = 1400;
  overlays.reset();
  useSettings.setState({
    settings: before,
    patch: ({ ui }) => {
      const { settings } = useSettings.getState();
      useSettings.setState({ settings: { ...settings, ui: { ...settings.ui, ...ui } as typeof settings.ui } });
    },
  });
  document.body.innerHTML = '<div id="text" tabindex="-1"></div><div data-reader-sidebar><input></div>';
  text = document.getElementById('text')!;
  field = document.querySelector('input')!;
  leaveScreen = addScreen({ home: () => text, reading: true });
  state = CLOSED;
  panels = new ReaderPanels(text, {
    state: () => state,
    set: (patch) => void (state = { ...state, ...patch }),
    search: search as unknown as ReaderSearch,
    reference: {} as ReferenceShelf,
    ready: () => true,
    stopMotion: vi.fn(),
  });
});
afterEach(() => {
  panels.dispose();
  leaveScreen();
  useSettings.setState({ settings: before });
});

describe('Search over a tab beside the text', () => {
  it.each([
    ['Escape', () => panels.close(true)],
    ['the Search button', () => panels.toggleSearch()],
  ])('%s gives it back, gives the text the keyboard, and changes nothing for the next book', (_, leave) => {
    panels.show('notes', false);
    expect(remembered()).toBe(true);
    panels.openSearch(true);
    expect(shown()).toBe('search');
    field.focus();
    leave();
    expect(shown()).toBe('notes');
    expect(document.activeElement).toBe(text);
    expect(remembered()).toBe(true);
    panels.close(true);
    expect(shown()).toBeNull();
    expect(remembered()).toBe(false);
  });
  it('the sidebar button closes all of it, and that is remembered', () => {
    panels.show('contents', false);
    panels.openSearch(false);
    panels.toggle();
    expect(shown()).toBeNull();
    expect(remembered()).toBe(false);
  });
  it('alone it just closes', () => {
    panels.openSearch(true);
    expect(remembered()).toBe(false);
    panels.close(true);
    expect(shown()).toBeNull();
  });
});

it('the same tab asked for again closes, another one takes its place', () => {
  panels.show('notes', true, true);
  panels.show('bookmarks', true, true);
  expect(shown()).toBe('bookmarks');
  panels.show('bookmarks', true, true);
  expect(shown()).toBeNull();
});

describe('a window that gets narrow', () => {
  it('folds the sidebar away and brings it back with the room', () => {
    panels.show('contents', false);
    resize(900);
    expect(shown()).toBeNull();
    expect(remembered()).toBe(true);
    resize(1400);
    expect(shown()).toBe('contents');
  });
  it('brings it back under what the reader has open by then', () => {
    panels.show('contents', false);
    resize(900);
    const close = vi.fn();
    overlays.open({ id: 'picture', kind: 'modal', close });
    resize(1400);
    expect(shown()).toBe('contents');
    expect(close).not.toHaveBeenCalled();
    expect(overlays.top()?.id).toBe('picture');
  });
  it('leaves it closed when the reader closed it', () => {
    panels.show('contents', false);
    panels.close(false);
    resize(900);
    resize(1400);
    expect(shown()).toBeNull();
  });
  it('leaves it open, over the text, while the reader types in it', () => {
    panels.show('notes', false);
    field.focus();
    resize(900);
    expect(shown()).toBe('notes');
    expect(press()).toBe('press');
    expect(shown()).toBeNull();
    expect(remembered()).toBe(true); // what floats is for a single use
  });
});

it('without room for both, the sidebar and Appearance take each other’s place; with it both stay', () => {
  window.innerWidth = 900;
  panels.show('contents', false);
  panels.toggleAppearance(false);
  expect([shown(), state.appearance.open]).toEqual([null, true]);
  panels.show('contents', false);
  expect([shown(), state.appearance.open]).toEqual(['contents', false]);
  panels.close(false);
  window.innerWidth = 1400;
  panels.show('contents', false);
  panels.toggleAppearance(false);
  expect([shown(), state.appearance.open]).toEqual(['contents', true]);
  expect(press()).toBe('press');
  expect([shown(), state.appearance.open]).toEqual(['contents', false]);
});
