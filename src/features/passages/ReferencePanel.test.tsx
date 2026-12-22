// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReaderSession } from '../reader/session/ReaderSession';
import { ReferenceShelf, textLocator } from './reference';
import { ReferenceButton } from './ReferenceButton';
import { openingScroll } from './openingScroll';
import { ReferencePanel } from './ReferencePanel';
import { useSettings } from '../../state/settingsStore';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));

let root: Root;
let box: HTMLElement;
let host: HTMLElement;
let shelf: ReferenceShelf;
let onPage: boolean;
const goToPassage = vi.fn();
const focusText = vi.fn();
const target = textLocator({ sectionIndex: 1, charOffset: 5 }, 0.2);

beforeEach(() => {
  vi.clearAllMocks();
  onPage = false;
  box = document.body.appendChild(document.createElement('div'));
  host = document.body.appendChild(document.createElement('main'));
  root = createRoot(box);
  shelf = new ReferenceShelf();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

function show(width: number) {
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({ width, right: width } as DOMRect);
  const session = {
    reference: shelf,
    goToPassage,
    openReference: (byKey?: boolean) => shelf.setOpen(true, byKey),
    focusText,
    showsPassage: () => onPage,
    placeOf: () => ({ chapter: null, progress: null }),
  } as unknown as ReaderSession;
  act(() =>
    root.render(
      <>
        <ReferenceButton session={session} />
        <ReferencePanel
          session={session}
          host={{ current: host }}
          pages={1}
          position={null}
          focusHome={() => host}
        />
      </>,
    ),
  );
}
const keep = () =>
  act(() =>
    shelf.keep({
      text: { kind: 'passage', paragraphs: ['One.', 'Two.'] },
      chapter: 'Chapter 2',
      progress: 0.2,
      target,
    }),
  );
const aside = () => document.querySelector('aside')!;
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name,
  );
const press = (el: Element, key: string) =>
  act(
    () =>
      void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })),
  );

it('shows nothing until something is kept, then a card in the margin', () => {
  show(1920);
  expect(document.querySelector('aside')).toBeNull();
  keep();
  expect(aside().textContent).toBe('Chapter 220%One.Two.Go to passage');
  expect(aside().style.width).toBe('360px');
  expect(aside().hasAttribute('data-floating')).toBe(false);
});

it('navigates only when asked to; Escape gives the keyboard back to the text', () => {
  show(1920);
  keep();
  press(aside().querySelector('[role=group]')!, 'Escape');
  expect(focusText).toHaveBeenCalledOnce();
  expect(goToPassage).not.toHaveBeenCalled();
  expect(shelf.getState().item).not.toBeNull();
  act(() => button('Go to passage')!.click());
  expect(goToPassage).toHaveBeenCalledExactlyOnceWith(target);
  act(() => button('Close reference')!.click());
  expect(document.querySelector('aside')).toBeNull();
});

it('has nothing to go to when the passage is on the page', () => {
  onPage = true;
  show(1920);
  keep();
  expect(button('Go to passage')).toBeUndefined();
  expect(aside().textContent).toContain('On this page');
});

it('waits behind a tab where there is no room, and folds away after going there', () => {
  show(480);
  keep();
  expect(aside().textContent).toBe('Reference');
  act(() => button('Reference')!.click()); // no pointer: from the keyboard
  expect(aside().dataset.floating).toBe('true');
  expect(document.activeElement).toBe(aside().querySelector('[role=group]'));
  press(document.activeElement!, 'Escape');
  expect(aside().textContent).toBe('Reference');
  act(() => button('Reference')!.click());
  act(() => button('Go to passage')!.click());
  expect(goToPassage).toHaveBeenCalledOnce();
  expect(aside().textContent).toBe('Reference');
});

it('never lies on the text by itself: without a margin the title bar has the button', () => {
  const { effectiveStyle } = useSettings.getState();
  const layout = { ...effectiveStyle.layout, marginX: 12 };
  useSettings.setState({ effectiveStyle: { ...effectiveStyle, layout } });
  try {
    show(480);
    expect(button('Reference')).toBeUndefined();
    keep();
    expect(document.querySelector('aside')).toBeNull();
    act(() => button('Reference')!.click());
    expect(aside().dataset.floating).toBe('true');
    expect(document.activeElement).toBe(aside().querySelector('[role=group]'));
    act(() => button('Reference')!.click());
    expect(document.querySelector('aside')).toBeNull();
  } finally {
    useSettings.setState({ effectiveStyle });
  }
});

it('says so when its place cannot be told from others', () => {
  show(1920);
  act(() =>
    shelf.keep({
      text: { kind: 'passage', paragraphs: ['Yes.'] },
      chapter: null,
      progress: null,
      target: 'unsure',
    }),
  );
  expect(aside().textContent).toContain('Its place can no longer be told for certain');
  expect(button('Go to passage')).toBeUndefined();
});

it('opens at a line deep in a paragraph with no line cut at the upper edge', () => {
  const line = { height: 19, view: 300, line: 25 };
  /** Line `n`, under 4 px of padding, its letters in the middle of it. */
  const at = (n: number) => openingScroll({ ...line, top: 4 + n * 25 + 3 });
  expect(at(5)).toBe(0);
  for (const n of [12, 13, 30, 77]) {
    expect((at(n) - 4) % 25).toBe(0);
    expect(4 + n * 25 - at(n)).toBe(150);
  }
  expect(openingScroll({ ...line, top: 400, line: NaN })).toBe(0);
});
