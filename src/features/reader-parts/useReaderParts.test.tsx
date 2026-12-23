// @vitest-environment jsdom
/** The parts together: what is open, and what happens to it when the reader moves on. */
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookSource } from '../../engine/book/BookSource';
import { overlays } from '../../state/overlayStore';
import { useFocusHome } from '../../ui/useFocusHome';
import { useReaderParts, type ReaderParts } from './useReaderParts';

const TEXT =
  '<p>Text<sup><a id="note" href="notes#n">1</a></sup> <sup><a id="odd" href="notes#x">2</a></sup> ' +
  '<a id="web" href="https://example.com/">web</a></p>';
const NOTES = '<p id="n"><a href="text#note">1</a> The note. <a href="https://example.org/x">out</a></p><p id="x">Not a note.</p>';

let root: Root;
let surface: HTMLElement;
let iframe: HTMLIFrameElement;
let doc: Document;
let parts: ReaderParts;
/** How far the page has been moved. */
let moved: number;
/** Lets the section with the notes be read. */
let read: () => void;
const onNavigate = vi.fn();

function Reader() {
  const now = useReaderParts({
    theme: { text: 'black', accent: 'red' },
    onNavigate,
    onOpenUrl: vi.fn(),
    onSearch: vi.fn(),
    onToggleBookmark: vi.fn(),
    onContents: vi.fn(),
    onAppearance: vi.fn(),
  });
  useFocusHome(() => surface, true);
  useLayoutEffect(() => void (parts = now));
  return now.element;
}
const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
const wait = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const open = () =>
  [...document.querySelectorAll('[role=dialog], [role=menu]')]
    .filter((e) => e.hasAttribute('data-open'))
    .map((e) => e.textContent);
const mouse = (id: string, type = 'click', init: MouseEventInit = {}) =>
  act(
    async () =>
      void doc
        .getElementById(id)!
        .dispatchEvent(
          new MouseEvent(type, { bubbles: true, cancelable: true, detail: 0, ...init }),
        ),
  );

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('DOMRect', globalThis.DOMRect ?? class {});
  onNavigate.mockClear();
  moved = 0;
  const box = document.createElement('div');
  surface = document.createElement('div');
  surface.dataset.readingSurface = '';
  surface.tabIndex = -1;
  iframe = document.createElement('iframe');
  surface.append(iframe);
  document.body.append(box, surface);
  doc = iframe.contentDocument!;
  doc.body.innerHTML = TEXT;
  surface.getBoundingClientRect = () => rect(0, 0, 800, 600);
  iframe.getBoundingClientRect = () => rect(0, -moved, 800, 5000);
  for (const a of doc.querySelectorAll('a')) a.getBoundingClientRect = () => rect(100, 300, 8, 12);
  const ready = new Promise<void>((r) => (read = r));
  const source = {
    sections: [
      { id: 'text' },
      {
        id: 'notes',
        createDocument: async () => {
          await ready;
          return new DOMParser().parseFromString(`<body>${NOTES}</body>`, 'text/html');
        },
      },
    ],
    resolveHref: (h: string) => ({
      index: h.startsWith('notes') ? 1 : 0,
      anchor: (d: Document) => d.getElementById(h.split('#')[1]!),
    }),
  } as unknown as BookSource;
  root = createRoot(box);
  await act(async () => root.render(<Reader />));
  parts.attach({ doc, index: 0 }, source);
});
afterEach(async () => {
  await wait(200);
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  overlays.reset();
  vi.unstubAllGlobals();
});

it('shows the note at its marker', async () => {
  read();
  await mouse('note');
  await wait();
  expect(open()).toEqual([expect.stringContaining('The note.')]);
  expect(parts.open).toBe(true);
});

it('says that it is loading when the note takes a while, then shows it', async () => {
  await mouse('note');
  await wait();
  expect(open()).toEqual([]);
  await wait(280);
  expect(open()).toEqual([expect.stringContaining('Loading note…')]);
  read();
  await wait();
  expect(open()).toEqual([expect.stringContaining('The note.')]);
});

it('follows a link that turned out to be no note', async () => {
  await mouse('odd');
  await wait(300);
  read();
  await wait(200);
  expect(onNavigate.mock.calls).toEqual([['notes#x']]);
  expect(open()).toEqual([]);
});

describe.each(['note', 'odd'])('a late answer for the link "%s" is dropped', (link) => {
  it.each<[string, () => unknown]>([
    ['the page moved on', () => (moved = 2000)],
    ['the section is gone', () => iframe.remove()],
    [
      'a key was pressed',
      () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
    ],
    [
      'the page was pressed',
      () =>
        surface.dispatchEvent(
          new CustomEvent('reader-pointer-down', { bubbles: true, detail: {} }),
        ),
    ],
  ])('when %s', async (_, happens) => {
    await mouse(link);
    await act(async () => void happens());
    read();
    await wait(300);
    expect(open()).toEqual([]);
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

it('a late note does not replace what was opened since', async () => {
  await mouse('note');
  await mouse('web');
  read();
  await wait(300);
  expect(open()).toEqual([expect.stringContaining('Open this link in your browser?')]);
});

it('closing the note while it loads is final', async () => {
  await mouse('note');
  await wait(300);
  await act(async () => parts.close());
  read();
  await wait(200);
  expect(open()).toEqual([]);
});

it('a note closed by the reader while it loads does not come back', async () => {
  await mouse('note');
  await wait(300);
  await act(async () => document.querySelector<HTMLElement>('[aria-label="Close note"]')!.click());
  await wait(200);
  read();
  await wait(100);
  expect(open()).toEqual([]);
});

it('a link in a note that leads out of the book asks first, and Cancel goes back to the text', async () => {
  read();
  await mouse('note');
  await wait();
  const link = [...document.querySelectorAll<HTMLElement>('[role=dialog] [role=link]')].find((e) => e.textContent === 'out')!;
  await act(async () => link.click());
  await wait(100);
  expect(open()).toEqual([expect.stringContaining('Open this link in your browser?')]);
  expect(overlays.snapshot().map((o) => o.kind)).toEqual(['modal']);
  await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!.click());
  await wait(200);
  expect(open()).toEqual([]);
  expect(document.activeElement).toBe(surface);
});

it('the note closes when its marker moves', async () => {
  read();
  await mouse('note');
  await wait(60);
  expect(open()).toHaveLength(1);
  moved = 120;
  await wait(200);
  expect(open()).toEqual([]);
  expect(parts.open).toBe(false);
});

it('the menu stays when the text only runs differently, as after a panel beside it has closed; the wheel closes it', async () => {
  await mouse('web', 'contextmenu', { button: 2, clientX: 100, clientY: 300 });
  await wait(60);
  moved = 120;
  await wait(200);
  expect(open()).toHaveLength(1);
  await act(async () => overlays.bookMoved());
  await wait(200);
  expect(open()).toEqual([]);
  expect(parts.open).toBe(false);
});

it('opens the menu with the key while the reading surface has the focus', async () => {
  await act(
    async () =>
      void surface.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: -1 }),
      ),
  );
  await wait();
  expect(open()).toEqual([expect.stringContaining('Add bookmark')]);
});
