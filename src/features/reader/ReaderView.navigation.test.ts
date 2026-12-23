// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import openExample from '../../../contract/examples/book_open.json';
import type { BookRecord } from '@contract/types';
import type { Locator } from '@contract/types';
import { here, openSettings } from '../../state/navigation';
import { useSettings } from '../../state/settingsStore';
import { epubSource } from '../../engine/book/epubSource';
import { noteStore } from '../notes/noteStore';
import { noteRow } from '../notes/testRows';
import { mocks } from './readerViewMocks';
import { root, container, saveRef, back, disk, open, key, emit, button, controlledFrames, relocate, followLink, backPill, chars, bookWithText, typeQuery, inField } from './readerViewHarness';

vi.mock('../../engine/book/epubSource', async () => (await import('./readerViewMocks')).epubSourceModule());
vi.mock('../../engine/renderers/createRenderer', async (original) => (await import('./readerViewMocks')).createRendererModule(original));
vi.mock('../../engine/input/smoothScroller', async () => (await import('./readerViewMocks')).smoothScrollerModule());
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

it('a jump offers the way back; Alt+Left and Alt+Right retrace it', async () => {
  await open();
  const left = { ...mocks.current, sectionIndex: 0, charOffset: 12, globalCharOffset: 12, progress: 0.12, snippet: 'left here' };
  await relocate(left);
  await key('End', { ctrlKey: true });
  await relocate({ charOffset: 9000, globalCharOffset: 9000, progress: 1 }, 'goto');
  expect(backPill()?.textContent).toBe('Back to 12%');
  await key('ArrowLeft', { altKey: true });
  expect(mocks.goTo).toHaveBeenLastCalledWith(left);
  expect(mocks.page).not.toHaveBeenCalled();
  await relocate(left, 'goto');
  expect(backPill()).toBeUndefined();
  await key('ArrowRight', { altKey: true });
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ charOffset: 9000, progress: 1 }));
});
it('in paged flow the way back stands in the margin; without a margin it goes by itself, but not from under the pointer or the focus', async () => {
  const group = () => container.querySelector<HTMLElement>('[aria-label="Return to where you were"]');
  const jump = async () => {
    await relocate({ sectionIndex: 0, charOffset: 12, globalCharOffset: 12, progress: 0.12 });
    await followLink({ charOffset: 9000, globalCharOffset: 9000, progress: 0.9 });
  };
  disk.reader.flow = 'paged';
  vi.useFakeTimers();
  try {
    await open();
    await jump();
    const wait = () => act(async () => vi.advanceTimersByTimeAsync(6500));
    await wait();
    expect(group()?.dataset.compact).toBe('true');
    expect(group()?.closest('[class*=dock]')).toBeNull();
    await act(async () => useSettings.getState().patchStyle({ layout: { marginY: 0 } }));
    await act(async () => group()!.querySelector('button')!.focus());
    await wait();
    expect(group()).not.toBeNull();
    await act(async () => container.querySelector<HTMLElement>('.reader-mount')!.focus());
    await wait();
    expect(group()).toBeNull();
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Back to 12%')).toBe(true); // More
    // Under bars that are kept there is room for it again.
    await act(async () => useSettings.getState().patch({ chrome: { pinned: true } }));
    await jump();
    await wait();
    expect(group()).not.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
it('a link inside the book is a jump too, and closing the book right after it keeps the way back', async () => {
  await open();
  await relocate({ sectionIndex: 0, charOffset: 12, globalCharOffset: 12, progress: 0.12 });
  await followLink({ charOffset: 9000, globalCharOffset: 9000, progress: 0.9 });
  expect(mocks.goTo).toHaveBeenLastCalledWith({ href: 'two' });
  expect(backPill()).toBeDefined();
  await act(async () => root.render(null));
  await open();
  expect(backPill()?.textContent).toBe('Back to 12%');
  await act(async () => backPill()!.click());
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ charOffset: 12, progress: 0.12 }));
});
it('the mouse side buttons retrace jumps', async () => {
  await open();
  await relocate({ sectionIndex: 0, charOffset: 12, globalCharOffset: 12, progress: 0.12 });
  await followLink({ charOffset: 9000, globalCharOffset: 9000, progress: 0.9 });
  const side = async (at: EventTarget, button: number) => {
    const up = new MouseEvent('mouseup', { button, bubbles: true, cancelable: true });
    await act(async () => void at.dispatchEvent(up));
    expect(up.defaultPrevented).toBe(true);
  };
  mocks.goTo.mockClear();
  // Settings goes, and the book under it stays where it is.
  await act(async () => openSettings());
  await side(window, 3);
  expect(here()).toBe('book');
  expect(mocks.goTo).not.toHaveBeenCalled();
  await side(window, 3);
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 0.12 }));
  await relocate({ charOffset: 12, globalCharOffset: 12, progress: 0.12 }, 'goto');
  // On the page too, which is a document of its own.
  await side(container.querySelector('iframe')!.contentDocument!, 4);
  expect(mocks.goTo).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 0.9 }));
  expect(mocks.goTo).toHaveBeenCalledTimes(2);
});
const enter = (input: HTMLInputElement) =>
  act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
it('the footer goes to a fraction of the book in the weights the progress uses', async () => {
  await open();
  await key('KeyG', { ctrlKey: true });
  const input = document.querySelector<HTMLInputElement>('#reader-goto')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '20');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await enter(input);
  // Sections hold 100 and 200 characters: a fifth of the book is in the first.
  expect(mocks.goTo).toHaveBeenCalledWith(expect.objectContaining({ sectionIndex: 0, progress: 0.2, snippet: '' }));
});

it('the end panel comes only when more is asked for at the end, and leads back or to the library', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  await open();
  const panel = () => document.querySelector('[role="dialog"]');
  // The renderer says so, whatever asked for the page: a key, a click or the wheel.
  const askAt = (t: number) => {
    now = t;
    return act(async () => emit('pastEnd', null));
  };
  await relocate({ charOffset: 9000, progress: 1 });
  expect(panel()).toBeNull(); // arriving is not asking
  await askAt(100);
  expect(panel()).toBeNull(); // still paging fast
  await askAt(1000);
  expect(panel()?.textContent).toContain('The end');
  const press = (label: string) => act(async () =>
    [...panel()!.querySelectorAll('button')].find((b) => b.textContent === label)!.click());
  await press('Read again');
  expect(mocks.edge).toHaveBeenCalledWith(0, 'start');
  await askAt(2000);
  await press('Back to library');
  expect(back).toHaveBeenCalledOnce();
});
it.each([['PageUp', {}], ['Space', { shiftKey: true }], ['ArrowLeft', {}], ['ArrowUp', {}]])(
  '%s closes the end panel and turns no page', async (code, extra) => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    await open();
    await relocate({ charOffset: 9000, progress: 1 });
    now = 1000;
    await act(async () => emit('pastEnd', null));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    const panel = () => document.querySelector('[role="dialog"]');
    const press = (more: KeyboardEventInit) => act(async () => void panel()!.querySelector('button')!.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...more })));
    await press({ code: 'PageDown' });
    expect(panel()).not.toBeNull();
    await press({ code, ...extra });
    expect(panel()).toBeNull();
    expect(mocks.page).not.toHaveBeenCalled();
  });
it('selecting words on the last page, up to its right edge, is not asking for more', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  disk.reader.flow = 'paged';
  await open();
  const surface = container.querySelector<HTMLElement>('.reader-mount')!;
  surface.getBoundingClientRect = () => ({ left: 0, width: 900 }) as DOMRect;
  const frame = surface.appendChild(document.createElement('iframe'));
  frame.getBoundingClientRect = () => ({ left: 0, width: 900 }) as DOMRect;
  await act(async () => void frame.dispatchEvent(new Event('load')));
  mocks.atEnd = true;
  await relocate({ charOffset: 9000, progress: 1 });
  now = 5000;
  const doc = frame.contentDocument!;
  doc.body.textContent = 'less a copyright notice';
  doc.getSelection()!.selectAllChildren(doc.body);
  await act(async () => void doc.body.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 850 })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

// ── Reader shell review ──
it.each([['zh', 290, 1], ['zh', 320, 2], ['en', 1430, 1], ['en', 1100, 2]] as const)(
  'a page turn of a real book counts as reading (%s, %i characters, %i pages)', async (language, chars, pages) => {
    const source = await epubSource('fixture');
    source.metadata.language = language;
    vi.mocked(epubSource).mockResolvedValueOnce(source);
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    window.innerWidth = 1280;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1280);
    mocks.pageChars = chars;
    mocks.effectivePages = pages;
    await open();
    const page = (n: number) => relocate({ charOffset: n * chars, globalCharOffset: n * chars, snippet: '' });
    await page(0);
    for (let n = 1; n <= 3; n++) {
      now += 20_000; // a pace someone can read at: faster is skimming, and does not count
      await page(n);
    }
    await relocate({ charOffset: 90_000, globalCharOffset: 90_000, snippet: '' }); // a flick through the book
    now += 1000;
    await act(async () => void (await saveRef.current!()));
    const saved = mocks.invoke.mock.calls.find(([c]) => c === 'stats_session_save')![1];
    expect(saved.session.charsRead).toBe(3 * chars);
  });
it('a page read after a jump is kept when the reader jumps on, and Home two turns in as well', async () => {
  await open();
  mocks.pageChars = 290; // the TXT, one page
  await relocate(chars(12_000));
  const contents = async (to: number) => {
    await key('KeyG', { ctrlKey: true });
    const input = document.querySelector<HTMLInputElement>('#reader-goto')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, String(to / 1000));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await enter(input);
    await relocate(chars(to), 'goto');
  };
  await contents(30_000);
  await relocate(chars(30_290));
  await contents(60_000);
  expect(backPill()).toBeUndefined();
  expect(button('Back to 30%')).toBeDefined();
  await relocate(chars(60_290));
  await relocate(chars(60_580));
  expect(button('Back to 30%')).toBeDefined(); // in the More menu
  expect(container.querySelector('[aria-label="Return to where you were"]')).toBeNull();
  await key('Home');
  await relocate(chars(60_000), 'goto');
  expect(container.querySelector('[aria-label="Return to where you were"]')?.textContent).toContain('Back to 61%');
});
it('Home where nothing moves, then auto-scroll: that is reading, not a jump', async () => {
  controlledFrames();
  await open();
  await relocate(chars(0), 'mount');
  await key('Home');
  await key('KeyS');
  await relocate(chars(3000));
  expect(container.querySelector('[aria-label="Return to where you were"]')).toBeNull();
});
it('going back to a chapter that cannot be loaded says so and keeps the way back', async () => {
  await open();
  await relocate(chars(12_000));
  await followLink(chars(90_000));
  mocks.goTo.mockResolvedValueOnce(undefined); // done, and no arrival was reported
  await key('ArrowLeft', { altKey: true });
  expect(mocks.toast.error).toHaveBeenCalledWith('This part of the book could not be opened.', expect.anything());
  expect(backPill()?.textContent).toBe('Back to 12%');
  await key('ArrowLeft', { altKey: true });
  await relocate(chars(12_000), 'goto');
  expect(mocks.toast.error).toHaveBeenCalledOnce();
  expect(backPill()).toBeUndefined();
});
it('a page turned while a place is loading calls the jump off without a complaint', async () => {
  await open();
  await relocate(chars(12_000));
  let done!: () => void;
  await followLink(chars(90_000));
  mocks.goTo.mockImplementationOnce(() => new Promise<void>((resolve) => (done = resolve)));
  await key('ArrowLeft', { altKey: true });
  await key('PageDown');
  await act(async () => done());
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

describe('a book that is opened for a highlight', () => {
  const row = noteRow('7', { bookId: openExample.result.book.id });
  /** The list of the highlights takes its time. */
  const openForNote = async () => {
    let answer!: () => void;
    const listed = new Promise<void>((done) => (answer = done));
    const other = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation(async (command: string, args: object) => {
      if (command !== 'annotations_list') return other(command, args);
      await listed;
      return { annotations: [row], books: [] };
    });
    bookWithText();
    await open(row.id);
    return () => act(async () => (answer(), void (await new Promise((done) => setTimeout(done, 50)))));
  };
  afterEach(() => noteStore.reset());
  it('goes there once its place is known', async () => {
    const answer = await openForNote();
    expect(mocks.goTo).not.toHaveBeenCalled();
    await answer();
    expect(mocks.goTo).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sectionIndex: row.anchor.sectionIndex, charOffset: row.anchor.startChar }),
    );
  });
  it('goes there after a failure too, and only once', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mocks.mount.mockRejectedValueOnce({ code: 'IO_ERROR', message: '' });
    const answer = await openForNote();
    await act(async () => button('Try again').click());
    await answer();
    expect(mocks.goTo).toHaveBeenCalledOnce();
    // Opened again by itself, the book opens where it was left.
    mocks.mount.mockRejectedValueOnce({ code: 'IO_ERROR', message: '' });
    await act(async () => useSettings.getState().setReader({ reader: { flow: 'paged' } }));
    await act(async () => button('Try again').click());
    await answer();
    expect(button('Try again')).toBeUndefined();
    expect(mocks.goTo).toHaveBeenCalledOnce();
  });
  it.each([
    ['has gone to a chapter', () => key('End', { ctrlKey: true })],
    ['reads on', () => key('PageDown')],
    [
      'has gone to a match on this page',
      async () => {
        await key('KeyF', { ctrlKey: true });
        await typeQuery('fox');
        mocks.rect.mockReturnValue({ left: 100, right: 120, top: 200, bottom: 220, marginLeft: 50 });
        await inField('Enter');
      },
    ],
  ])('stays where the reader is who %s meanwhile', async (_, go) => {
    const answer = await openForNote();
    await go();
    mocks.rect.mockReturnValue(null);
    mocks.goTo.mockClear();
    await answer();
    expect(mocks.goTo).not.toHaveBeenCalled();
  });
});

it('a tick stands beside the line of a long jump for a moment, and beside no other', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  try {
    mocks.rect.mockReturnValue({ left: 200, top: 100, right: 210, bottom: 120, marginLeft: 180 });
    const tick = () => container.querySelector<HTMLElement>('[data-arrival]');
    const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
    await open();
    await relocate(chars(12_000));
    await followLink(chars(12_100)); // a place in sight
    await wait(50);
    expect(tick()).toBeNull();
    await followLink(chars(60_000));
    await wait(50);
    expect(tick()?.style.cssText).toContain('left: 172px; top: 100px; height: 20px;');
    await wait(2400);
    expect(tick()).toBeNull();
    await relocate(chars(90_000)); // reading on
    await wait(50);
    expect(tick()).toBeNull();
    await key('Home');
    await relocate({ ...chars(0), sectionIndex: 0 }, 'goto');
    await wait(50);
    expect(tick()).toBeNull(); // the start of a chapter is plain to see
  } finally {
    vi.useRealTimers();
  }
});

it('after a jump to a kept passage the tick stands beside the passage, not at the top of the view', async () => {
  const { ReaderSession } = await import('./session/ReaderSession');
  bookWithText();
  const frame = controlledFrames();
  const session = new ReaderSession(openExample.result.book as BookRecord, container, { onBack: back });
  await act(async () => session.start());
  const passage = chars(60_000);
  const top = chars(59_800);
  // Out of sight before the jump, in the middle of the view after it.
  mocks.rect.mockImplementation((at: Locator) =>
    (mocks.getLocator() as Locator).charOffset === top.charOffset && at.charOffset >= top.charOffset
      ? { left: 200, top: (at.charOffset - top.charOffset) * 2, right: 210, bottom: (at.charOffset - top.charOffset) * 2 + 20, marginLeft: 180 }
      : null);
  await relocate(chars(12_000));
  await act(async () => session.goToPassage({ ...mocks.current, ...passage }));
  await relocate(top, 'goto');
  await frame();
  const { cue } = session.getState();
  session.dispose();
  expect(cue).toMatchObject({ top: 400, height: 20 });
});

it('the way back names its chapter', async () => {
  await open();
  await relocate({ sectionIndex: 0, charOffset: 12, progress: 0.12 });
  await followLink({ sectionIndex: 1, charOffset: 9000, progress: 0.9 });
  const pill = container.querySelector('[aria-label="Return to where you were"] button')!;
  await act(async () => void pill.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
  await vi.waitFor(() => expect(document.querySelector('[role="tooltip"]')?.textContent).toMatch(/^First chapter\s*Alt\+/));
});
it('the end panel stays away when the reader goes back before it is up', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  await open();
  await relocate({ charOffset: 9000, progress: 1 });
  now = 1000;
  await act(async () => {
    emit('pastEnd', null);
    emit('relocate', { locator: { ...mocks.current, charOffset: 8000, progress: 0.8 }, reason: 'scroll' });
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 350)));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
