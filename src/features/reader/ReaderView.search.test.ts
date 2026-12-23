// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useSettings } from '../../state/settingsStore';
import { overlays } from '../../state/overlayStore';
import { mocks } from './readerViewMocks';
import { container, open, key, sidebar, relocate, backPill, bodies, bookWithText, field, typeQuery, inField, tabNow, loadSection, popup } from './readerViewHarness';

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

describe('Search and Go to asked for while the book opens', () => {
  const opening = async (...keys: [string, object?][]) => {
    let ready!: () => void;
    mocks.mount.mockImplementationOnce(() => new Promise<void>((resolve) => (ready = resolve)));
    await open();
    for (const [code, extra] of keys) await key(code, extra);
    const before = [sidebar().getAttribute('data-open'), !!document.querySelector('#reader-goto')];
    expect(before).toEqual([keys.some(([code]) => code === 'KeyT') ? 'true' : 'false', false]);
    await act(async () => ready());
    return { tab: sidebar().getAttribute('data-open') === 'true' && sidebar().querySelector('[role="tab"][aria-selected="true"]')?.textContent, goto: !!document.querySelector('#reader-goto') };
  };
  const ctrl = { ctrlKey: true };
  it.each<[string, [string, object?][], { tab: string | false; goto: boolean }]>([
    ['Ctrl+F', [['KeyF', ctrl]], { tab: 'Search', goto: false }],
    ['the last one counts', [['KeyF', ctrl], ['KeyG', ctrl]], { tab: false, goto: true }],
    ['Escape calls it off', [['KeyG', ctrl], ['Escape']], { tab: false, goto: false }],
    ['another panel comes instead', [['KeyG', ctrl], ['KeyT']], { tab: 'Contents', goto: false }],
    ['Ctrl+D is ignored and changes nothing', [['KeyF', ctrl], ['KeyD', ctrl]], { tab: 'Search', goto: false }],
  ])('%s', async (_name, keys, expected) => {
    expect(await opening(...keys)).toEqual(expected);
    expect(mocks.invoke.mock.calls.some(([name]) => name === 'bookmark_add')).toBe(false);
  });
});

it('Ctrl+F searches the book in the sidebar; Escape closes it, and the search is still there afterwards', async () => {
  bookWithText();
  await open();
  await key('KeyF', { ctrlKey: true });
  expect(sidebar().getAttribute('data-open')).toBe('true');
  expect(tabNow()).toBe('Search');
  expect(document.activeElement).toBe(field());
  expect(useSettings.getState().settings.ui.tocOpen).toBe(false); // never opens by itself next time
  await typeQuery('fox');
  expect(container.querySelectorAll('[data-hit]')).toHaveLength(3);
  await inField('Escape');
  expect(sidebar().getAttribute('data-open')).toBe('false');
  expect((document.activeElement as HTMLElement).className).toBe('reader-mount');
  await key('KeyT'); // T is for Contents, whatever was open last
  expect(tabNow()).toBe('Contents');
  await key('KeyF', { ctrlKey: true });
  expect(field()?.value).toBe('fox');
  expect(container.querySelectorAll('[data-hit]')).toHaveLength(3);
});

it('Escape in the search field closes the search before another panel, and full screen comes last', async () => {
  window.innerWidth = 1280;
  bookWithText();
  await open();
  await key('F11');
  await key('KeyF', { ctrlKey: true });
  await act(async () => (container.querySelector('.reader-mount') as HTMLElement).focus());
  await key('KeyA'); // Appearance is on top now
  const appearance = () => overlays.snapshot().some((o) => o.id === 'reader.appearance');
  expect(appearance()).toBe(true);
  await act(async () => field()!.focus());
  await inField('Escape');
  expect(sidebar().getAttribute('data-open')).toBe('false');
  expect(appearance()).toBe(true);
  await key('Escape');
  expect(appearance()).toBe(false);
  expect(mocks.window?.fullscreen).toBe(true);
  await key('Escape');
  expect(mocks.window?.fullscreen).toBe(false);
});

it('stepping through the matches is one jump: one step back returns to the page the reader left', async () => {
  bookWithText();
  await open();
  const left = { ...mocks.current, sectionIndex: 0, charOffset: 0, progress: 0.12, snippet: 'left here' };
  await relocate(left);
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  mocks.pageChars = 4; // every match is on a page of its own
  for (const [sectionIndex, charOffset, progress] of [[0, 2, 0.13], [1, 4, 0.5], [1, 16, 0.9]] as const) {
    await inField('Enter');
    expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ sectionIndex, charOffset }));
    await relocate({ sectionIndex, charOffset, progress }, 'goto');
  }
  expect(backPill()?.textContent).toBe('Back to 12%');
  await key('ArrowLeft', { altKey: true });
  expect(mocks.goTo).toHaveBeenLastCalledWith(left);
  await relocate(left, 'goto');
  expect(backPill()).toBeUndefined();
});

it('a match that can be read where it is does not move the page', async () => {
  bookWithText();
  await open();
  await key('KeyM'); // paged: whatever has a place on the page can be read
  mocks.rect.mockReturnValue({ left: 100, right: 120, top: 200, bottom: 220, marginLeft: 50 });
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  await inField('Enter');
  expect(container.querySelector('[data-hit][aria-current="true"]')).not.toBeNull();
  expect(mocks.goTo).not.toHaveBeenCalled();
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

it.each([[700, 'false'], [900, 'true'], [1280, 'true']])(
  'at %i px a picked match leaves the search open beside the text: %s',
  async (width, still) => {
    window.innerWidth = width;
    bookWithText();
    await open();
    await key('KeyF', { ctrlKey: true });
    await typeQuery('fox');
    await act(async () => container.querySelectorAll<HTMLElement>('[data-hit]')[1]!.click());
    expect(mocks.goTo).toHaveBeenCalledOnce();
    expect(sidebar().getAttribute('data-open')).toBe(still);
  },
);

it('under 800 px Enter goes to the match and closes the panel; the match stays marked until Escape', async () => {
  window.innerWidth = 480;
  bookWithText();
  await open();
  await key('F11');
  const doc = await loadSection(bodies[1]!);
  const highlights = new Map<string, unknown>();
  Object.assign(doc.defaultView!, { CSS: { highlights }, Highlight: class {} });
  mocks.rect.mockReturnValue({ left: 100, right: 120, top: 200, bottom: 220, marginLeft: 50 });
  await key('KeyF', { ctrlKey: true });
  await typeQuery('one');
  await inField('Enter');
  const marks = () => [...highlights.keys()].filter((k) => k.startsWith('folio-search'));
  // The panel lay over the match: it closes as it does for a row, and the text has the keyboard.
  expect(sidebar().getAttribute('data-open')).toBe('false');
  expect((document.activeElement as HTMLElement).className).toBe('reader-mount');
  expect(marks()).toEqual(['folio-search-current']);
  await key('Escape');
  expect(marks()).toEqual([]);
  expect(mocks.window?.fullscreen).toBe(true);
  await key('Escape');
  expect(mocks.window?.fullscreen).toBe(false);
});

it('before this page: nothing after the page is listed once the reader is back from a look ahead', async () => {
  bookWithText();
  await open();
  const hits = () => [...container.querySelectorAll('[data-hit]')].map((h) => h.getAttribute('data-hit'));
  const status = () => sidebar().querySelector('[role="status"]')?.textContent;
  const scope = () => [...sidebar().querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent);
  await relocate({ sectionIndex: 1, charOffset: 12, progress: 0.97 }, 'goto');
  await key('KeyF', { ctrlKey: true });
  await typeQuery('fox');
  const before = [...sidebar().querySelectorAll('button')].find((b) => b.textContent === 'Before this page')!;
  await act(async () => before.click());
  await typeQuery('foxes');
  await typeQuery('fox');
  expect(hits()).toEqual(['0:2', '1:4']);
  await inField('Escape');
  await relocate({ sectionIndex: 0, charOffset: 5, progress: 0.1 }, 'goto');
  await key('KeyF', { ctrlKey: true });
  expect(container.innerHTML).not.toMatch(/data-hit="1:/); // at once, before any search has run
  await typeQuery('one');
  expect(hits()).toEqual([]);
  expect(sidebar().textContent).toContain('It does not appear before this page.');
  await typeQuery('fox');
  expect(hits()).toEqual(['0:2']);
  // On a visit to a match the place stays, and the panel names it.
  await inField('Enter');
  await relocate({ sectionIndex: 0, charOffset: 0, progress: 0 }, 'goto');
  mocks.rect.mockReturnValue(null);
  await relocate({ sectionIndex: 0, charOffset: 1, progress: 0.01 });
  expect(status()).toMatch(/^1 of 1/);
  expect(scope()).not.toContain('Before this page');
});

it('Ctrl+F searches for what is selected in the text; in the field it only selects what is typed there', async () => {
  bookWithText();
  await open();
  const doc = await loadSection(bodies[1]!);
  const select = (from: number, to: number) => doc.getSelection()!.setBaseAndExtent(doc.querySelector('p')!.firstChild!, from, doc.querySelector('p')!.firstChild!, to);
  select(4, 7);
  await key('KeyF', { ctrlKey: true });
  expect(field()!.value).toBe('fox');
  await typeQuery('one');
  await key('KeyF', { ctrlKey: true });
  expect(field()!.value).toBe('one');
  await inField('Escape');
  doc.getSelection()!.removeAllRanges();
  await key('KeyF', { ctrlKey: true });
  expect(field()!.value).toBe('one'); // nothing selected: the last words stay
});

it.each([
  ['the search is closed', false],
  ['a search over the contents gives the sidebar back', true],
])('Earlier mentions end when %s: Ctrl+F then searches the whole book', async (_case, docked) => {
  if (docked) window.innerWidth = 1400;
  bookWithText();
  await open();
  if (docked) await key('KeyT');
  const doc = await loadSection(bodies[1]!);
  const text = doc.querySelector('p')!.firstChild!;
  doc.getSelection()!.setBaseAndExtent(text, 4, text, 7);
  await act(async () => doc.querySelector('p')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
  await act(async () => popup('[role=menuitem]', 'Earlier mentions').click());
  const status = () => sidebar().querySelector('[role=status]')!.textContent;
  await vi.waitFor(() => expect(status()).toMatch(/before/));
  doc.getSelection()!.removeAllRanges();
  await inField('Escape');
  await key('KeyF', { ctrlKey: true });
  expect(field()!.value).toBe('fox');
  await vi.waitFor(() => expect(status()).toBe('3 matches'));
});
