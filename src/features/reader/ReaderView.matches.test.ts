// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Locator } from '@contract/types';
import { useSettings } from '../../state/settingsStore';
import { epubSource } from '../../engine/book/epubSource';
import { overlays } from '../../state/overlayStore';
import { mocks } from './readerViewMocks';
import { container, open, key, button, sidebar, relocate, bodies, bookWithText, field, typeQuery, inField, loadSection } from './readerViewHarness';

vi.mock('../../engine/book/epubSource', async () => (await import('./readerViewMocks')).epubSourceModule());
vi.mock('../../engine/renderers/createRenderer', async (original) => (await import('./readerViewMocks')).createRendererModule(original));
vi.mock('../../engine/input/smoothScroller', async () => (await import('./readerViewMocks')).smoothScrollerModule());
vi.mock('../../engine/locator', async (original) => (await import('./readerViewMocks')).locatorModule(original));
vi.mock('@tauri-apps/api/core', async () => (await import('./readerViewMocks')).tauriCoreModule());
vi.mock('../../ipc/commands', async (original) => (await import('./readerViewMocks')).commandsModule(original));
vi.mock('../../ipc/events', async () => (await import('./readerViewMocks')).eventsModule());
vi.mock('../../ui/useWindowState', async () => (await import('./readerViewMocks')).useWindowStateModule());
vi.mock('../../ui/TitleBar', async () => (await import('./readerViewMocks')).titleBarModule());
vi.mock('../../ui/Toaster', async () => (await import('./readerViewMocks')).toasterModule());
vi.mock('sonner', async () => (await import('./readerViewMocks')).sonnerModule());
vi.mock('@tauri-apps/api/webview', async () => (await import('./readerViewMocks')).webviewModule());
vi.mock('./ReaderChrome', async () => (await import('./readerViewMocks')).readerChromeModule());
vi.mock('../txt/TxtSettingsDialogs', async (original) => (await import('./readerViewMocks')).txtDialogsModule(original));

it.each([
  ['a page key', () => key('PageDown'), 0],
  ['the wheel over the text', () => act(async () => void container.querySelector('.reader-mount')!.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))), 0],
  ['End', () => key('End', { ctrlKey: true }), 0],
  ['the wheel over the results', () => act(async () => void container.querySelector('[role="tabpanel"]')!.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))), 1],
  ['Tab in the panel', () => act(async () => void field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }))), 1],
] as const)('a step that waits for the scan, then %s', async (_, go, opened) => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  bookWithText();
  const source = await epubSource('');
  const last = source.sections[1]!;
  const read = last.createDocument!.bind(last);
  last.createDocument = async () => (await promise, read());
  await open();
  await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 });
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  await act(async () =>
    void field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })));
  await go();
  mocks.goTo.mockClear();
  await act(async () => (resolve(), void (await new Promise((r) => setTimeout(r, 200)))));
  expect(container.querySelectorAll('[data-hit]')).toHaveLength(3);
  expect(mocks.goTo).toHaveBeenCalledTimes(opened);
});

it('F3 goes on through the matches after one was clicked, wherever the focus is, but not under a dialog', async () => {
  window.innerWidth = 480; // the panel closes over the match, which stays marked
  bookWithText();
  await open();
  await key('F3', { key: 'F3' });
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  await act(async () => container.querySelectorAll<HTMLElement>('[data-hit]')[0]!.click());
  expect(sidebar().getAttribute('data-open')).toBe('false');
  const places = () => mocks.goTo.mock.calls.map(([to]) => (to as Locator).sectionIndex);
  expect(places()).toEqual([0]);
  await key('F3', { key: 'F3' });
  await key('F3', { key: 'F3', shiftKey: true });
  expect(places()).toEqual([0, 1, 0]);
  await act(async () => overlays.open({ id: 'x', kind: 'modal' }));
  await key('F3', { key: 'F3' });
  expect(places()).toHaveLength(3);
  await act(async () => overlays.close('x'));
  await key('KeyF', { ctrlKey: true });
  await act(async () => void field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3', code: 'F3', bubbles: true, cancelable: true })));
  expect(places()).toHaveLength(4); // one step, not one of the panel and one of the reader
});

const press = async (target: EventTarget, extra: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key: 'F3', code: 'F3', bubbles: true, cancelable: true, ...extra });
  await act(async () => void target.dispatchEvent(event));
  return event.defaultPrevented;
};
const mount = () => container.querySelector<HTMLElement>('.reader-mount')!;

it('Enter goes on from the page the reader has moved to, not from the match they left', async () => {
  bookWithText();
  await open();
  await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 });
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  await inField('Enter');
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ sectionIndex: 0, charOffset: 2 }));
  await relocate({ sectionIndex: 0, charOffset: 2, progress: 0.1 }, 'goto');
  await relocate({ sectionIndex: 1, charOffset: 10, progress: 0.8 });
  await inField('Enter');
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ sectionIndex: 1, charOffset: 16 }));
});

describe('F3', () => {
  it('goes through the matches from the text and from the bar, also when the search was closed', async () => {
    bookWithText();
    await open();
    await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 });
    await key('KeyF', { ctrlKey: true });
    await typeQuery('fox');
    const wentTo = (sectionIndex: number, charOffset: number) =>
      expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ sectionIndex, charOffset }));
    expect(await press(mount())).toBe(true);
    wentTo(0, 2);
    expect(await press(button('Sidebar toggle'))).toBe(true);
    wentTo(1, 4);
    await inField('Escape');
    expect(sidebar().getAttribute('data-open')).toBe('false');
    await press(mount());
    wentTo(1, 16);
    await press(mount(), { shiftKey: true });
    wentTo(1, 4);
    expect(mocks.goTo).toHaveBeenCalledTimes(4);
    expect(sidebar().getAttribute('data-open')).toBe('false');
  });
  it('steps once in the panel', async () => {
    bookWithText();
    await open();
    await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 });
    await key('KeyF', { ctrlKey: true });
    await typeQuery('fox');
    await press(field()!);
    expect(mocks.goTo).toHaveBeenCalledOnce();
  });
  it('marks the match it goes to while the search is closed, until Escape', async () => {
    window.innerWidth = 1280; // the panel is beside the text: closing it takes its marks away
    bookWithText();
    await open();
    const doc = await loadSection(bodies[1]!);
    const highlights = new Map<string, unknown>();
    Object.assign(doc.defaultView!, { CSS: { highlights }, Highlight: class {} });
    mocks.rect.mockReturnValue({ left: 100, right: 120, top: 200, bottom: 220, marginLeft: 50 });
    const marks = () => [...highlights.keys()].filter((k) => k.startsWith('folio-search'));
    await key('KeyF', { ctrlKey: true });
    await typeQuery('one');
    await inField('Escape');
    expect(marks()).toEqual([]);
    await press(mount());
    expect(marks()).toEqual(['folio-search-current']);
    await key('Escape');
    expect(marks()).toEqual([]);
  });
  it('leaves the match marked when Contents opens and closes', async () => {
    window.innerWidth = 1280;
    bookWithText();
    await open();
    const doc = await loadSection(bodies[1]!);
    const highlights = new Map<string, unknown>();
    Object.assign(doc.defaultView!, { CSS: { highlights }, Highlight: class {} });
    mocks.rect.mockReturnValue({ left: 100, right: 120, top: 200, bottom: 220, marginLeft: 50 });
    const marks = () => [...highlights.keys()].filter((k) => k.startsWith('folio-search'));
    await key('KeyF', { ctrlKey: true });
    await typeQuery('one');
    await inField('Escape');
    await press(mount());
    for (const isOpen of ['true', 'false']) {
      await key('KeyT');
      expect(sidebar().getAttribute('data-open')).toBe(isOpen);
      expect(marks()).toEqual(['folio-search-current']);
    }
    // From the search itself another tab takes the marks away.
    await key('KeyF', { ctrlKey: true });
    await key('KeyB', { ctrlKey: true });
    expect(marks()).toEqual([]);
  });
  it('takes away what was selected before: the match is what is meant now', async () => {
    bookWithText();
    await open();
    await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 });
    const doc = await loadSection(bodies[0]!);
    await key('KeyF', { ctrlKey: true });
    await typeQuery('fox');
    await inField('Escape');
    doc.getSelection()!.selectAllChildren(doc.body);
    await press(mount());
    expect(mocks.goTo).toHaveBeenCalledOnce();
    expect(doc.getSelection()!.isCollapsed).toBe(true);
  });
  it('does nothing without matches, under a menu or dialog, with Ctrl, or where it has another job', async () => {
    bookWithText();
    await open();
    expect(await press(mount())).toBe(false);
    await key('KeyF', { ctrlKey: true });
    await typeQuery('wolf');
    expect(await press(mount())).toBe(false);
    await typeQuery('fox');
    expect(await press(mount(), { ctrlKey: true })).toBe(false);
    await act(async () => overlays.open({ id: 'menu', kind: 'modal' }));
    expect(await press(mount())).toBe(false);
    await act(async () => overlays.close('menu'));
    await act(async () => useSettings.getState().patch({ keybindings: { 'bookmark.toggle': ['F3'] } }));
    expect(await press(mount())).toBe(true); // a bookmark
    expect(mocks.goTo).not.toHaveBeenCalled();
  });
});
