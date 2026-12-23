// @vitest-environment jsdom
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { overlays } from '../../state/overlayStore';
import { useFocusHome } from '../../ui/useFocusHome';
import type { ReferenceShelf } from '../passages/reference';
import { buildTocSpans } from '../toc/tocModel';
import { GoToPosition } from './GoToPosition';
import { CLOSED, ReaderPanels } from './session/panels';
import type { ReaderSearch } from './session/readerSearch';

/** The real "Go to" with the real panels: who has the keyboard after a place was chosen. */
const toc = [{ label: 'One', href: 'c0' }];
const places = {
  toc,
  spans: buildTocSpans(toc, { resolve: () => 0, weights: [100], chapterKey: (s) => `${s}` }),
  current: null,
  entryAt: () => null,
  measured: true,
  bookmarks: [],
  onEntry: vi.fn(),
  onBookmark: vi.fn(),
  onSearch: vi.fn(),
};
let panels: ReaderPanels;
const went = vi.fn();
function Reader() {
  const text = useRef<HTMLDivElement>(null);
  const [goto, setGoto] = useState(false);
  const attach = (el: HTMLDivElement | null) => {
    text.current = el;
    if (el && !panels)
      panels = new ReaderPanels(el, {
        state: () => CLOSED,
        set: (patch) => patch.goto !== undefined && setGoto(patch.goto),
        search: {} as ReaderSearch,
        reference: {} as ReferenceShelf,
        ready: () => true,
        stopMotion: vi.fn(),
      });
  };
  useFocusHome(() => text.current, true);
  return (
    <>
      <div ref={attach} id="text" tabIndex={-1} />
      <div data-note-card="">
        <textarea />
      </div>
      <GoToPosition
        progress={0.3}
        open={goto}
        onOpenChange={(open) => panels.setGoto(open)}
        places={places}
        onGo={went}
        onLeave={() => panels.leaveGoto()}
      />
    </>
  );
}

let root: Root;
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const percent = () => document.querySelector('button')!;
const text = () => document.getElementById('text')!;
const key = (el: Element, k: string) =>
  act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })));
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  went.mockClear();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<Reader />));
  await settle();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  overlays.reset();
  panels = undefined as unknown as ReaderPanels;
});

const ways: Record<string, () => Promise<void>> = {
  'Ctrl+G in the text': async () => {
    await key(text(), 'g');
    await act(async () => panels.setGoto(true));
  },
  'Enter on the percentage': async () => {
    percent().focus();
    await key(percent(), 'Enter');
    await act(async () => percent().click());
  },
};
const field = () => document.querySelector<HTMLInputElement>('#reader-goto')!;
const choose = async () => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), '50');
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await key(field(), 'Enter');
  await settle(300);
  expect(went).toHaveBeenCalledExactlyOnceWith(0.5);
};

it.each(Object.keys(ways))('opened by %s: after a place was chosen the text has the keyboard', async (way) => {
  await ways[way]!();
  await settle();
  expect(document.activeElement).toBe(field());
  await choose();
  expect(document.activeElement).toBe(text());
});
it('Escape goes back to the percentage it was opened from', async () => {
  await ways['Enter on the percentage']!();
  await settle();
  await key(document.activeElement!, 'Escape');
  await settle(300);
  expect(document.activeElement).toBe(percent());
});
it('a note that is being written goes on, also after a place was chosen', async () => {
  const note = document.querySelector('textarea')!;
  note.focus();
  await key(note, 'g');
  await act(async () => panels.setGoto(true));
  await settle();
  await choose();
  expect(document.activeElement).toBe(note);
});
