// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePercent } from './parsePercent';
import { addScreen } from '../../ui/focusHome';
import { buildTocSpans } from '../toc/tocModel';
import type { GoToPlaces } from './goto/GoToForm';
import { ReaderFooter } from './ReaderFooter';
import { NO_TIME_LEFT, type TimeLeft } from './session/timeLeft';

let root: Root, container: HTMLElement, text: HTMLElement;
const seek = vi.fn();
const end = vi.fn();
const setGoto = vi.fn();
const leaveGoto = vi.fn();
let leave: () => void;
const toc = Array.from({ length: 9 }, (_, i) => ({ label: `Chapter ${i + 1}`, href: `c${i + 1}` }));
const places: GoToPlaces = {
  toc,
  spans: buildTocSpans(toc, {
    resolve: (href) => Number(href.slice(1)),
    weights: Array.from({ length: 10 }, () => 100),
    chapterKey: (start) => `s:${start}`,
  }),
  current: '2',
  entryAt: (p) => (p < 0.1 ? null : String(Math.floor(p * 10) - 1)),
  measured: true,
  bookmarks: [],
  onEntry: vi.fn(),
  onBookmark: vi.fn(),
  onSearch: vi.fn(),
};
const chapterAt = (p: number) => (p < 0.1 ? null : `Chapter ${Math.floor(p * 10)}`);
const render = (progress: number, extra: { timeLeft?: TimeLeft; open?: boolean } = {}) =>
  act(async () =>
    root.render(
      <ReaderFooter
        chapter={chapterAt(progress)}
        progress={progress}
        ticks={[0.25, 0.5]}
        timeLeft={extra.timeLeft ?? NO_TIME_LEFT}
        chapterAt={chapterAt}
        onSeek={seek}
        goto={{ open: extra.open ?? false, onOpenChange: setGoto, places, onLeave: leaveGoto }}
        onEnd={end}
      />,
    ),
  );
const slider = () => container.querySelector<HTMLElement>('[role="slider"]')!;
const pointer = (type: string, x: number) =>
  act(async () => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, button: 0 });
    slider().dispatchEvent(e);
  });
const press = (key: string) =>
  act(
    async () =>
      void slider().dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      ),
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.body.appendChild(document.createElement('div'));
  text = document.body.appendChild(document.createElement('div'));
  text.tabIndex = -1;
  leave = addScreen({ home: () => text, reading: true });
  root = createRoot(container);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, 20),
  );
});
afterEach(async () => {
  leave();
  await act(async () => root.unmount());
  container.remove();
  text.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('progress bar', () => {
  it('previews chapter and percent under the pointer without moving the book', async () => {
    await render(0.31);
    expect(slider().getAttribute('aria-valuetext')).toBe('31%, Chapter 3');
    await pointer('pointermove', 720);
    expect(container.textContent).toContain('Chapter 7');
    expect(container.textContent).toContain('72%');
    expect(seek).not.toHaveBeenCalled();
    await pointer('pointerout', 720);
    expect(container.textContent).not.toContain('Chapter 7');
  });

  it('moves the book once, when the drag ends, and waits at the target until the text is there', async () => {
    await render(0.31);
    await pointer('pointerdown', 400);
    await pointer('pointermove', 600);
    await pointer('pointermove', 800);
    expect(seek).not.toHaveBeenCalled();
    await pointer('pointerup', 800);
    expect(seek).toHaveBeenCalledExactlyOnceWith(0.8);
    expect(slider().getAttribute('aria-valuenow')).toBe('80'); // no flicker back to 31
    await render(0.799);
    await render(0.82);
    expect(slider().getAttribute('aria-valuenow')).toBe('82');
  });

  it('Escape lets go of a drag without moving and without closing anything else', async () => {
    await render(0.31);
    const other = vi.fn();
    window.addEventListener('keydown', other);
    await pointer('pointerdown', 400);
    await act(
      async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
    );
    await pointer('pointerup', 400);
    window.removeEventListener('keydown', other);
    expect(seek).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
    expect(slider().getAttribute('aria-valuenow')).toBe('31');
  });

  it('keys step in whole percent and move the book once they rest', async () => {
    await render(0.31);
    await press('ArrowRight');
    await press('ArrowRight');
    await press('PageUp');
    expect(slider().getAttribute('aria-valuetext')).toBe('43%, Chapter 4');
    expect(seek).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(400));
    expect(seek).toHaveBeenCalledExactlyOnceWith(0.43);
    await press('End');
    await press('Enter');
    expect(seek).toHaveBeenLastCalledWith(1);
    await press('Home');
    await act(async () => slider().focus());
    await press('Escape');
    expect(document.activeElement).toBe(text);
    await act(async () => vi.advanceTimersByTime(400));
    expect(seek).toHaveBeenCalledTimes(2); // Home was taken back
  });
});

describe('ReaderFooter', () => {
  it('shows the chapter, whole percent and the time left', async () => {
    await render(0.314, {
      timeLeft: { chapter: '12 min left in chapter', book: '3 h left in book' },
    });
    expect(container.textContent).toContain('Chapter 3');
    expect(container.textContent).toContain('31%');
    expect(container.querySelector('[data-slot="time-left"]')?.textContent).toBe(
      '12 min left in chapter3 h left in book',
    );
  });

  it('offers the end panel instead of an estimate at the end', async () => {
    await render(1, { timeLeft: { chapter: null, book: '2 min left in book' } });
    expect(container.textContent).not.toContain('min left');
    const button = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'End of book',
    )!;
    await act(async () => button.click());
    expect(end).toHaveBeenCalledOnce();
  });

  it('goes to a typed percentage and explains one that is not a place in the book', async () => {
    await render(0.31, { open: true });
    const input = document.querySelector<HTMLInputElement>('#reader-goto')!;
    const type = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          value,
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    const submit = () =>
      act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    const chosen = () => document.getElementById(input.getAttribute('aria-activedescendant') ?? '')?.textContent;
    expect(input.value).toBe('31%');
    await type('130%');
    expect(document.body.textContent).toContain('Enter a number from 0 to 100.');
    await submit();
    expect(seek).not.toHaveBeenCalled();
    await type('72');
    expect(document.body.textContent).toContain('Chapter 7');
    expect(chosen()).toBe('72%of the book');
    await submit();
    expect(seek).toHaveBeenCalledExactlyOnceWith(0.72);
    expect(leaveGoto).toHaveBeenCalledOnce();
  });
});

it('reads percentages the way people type them', () => {
  expect(parsePercent('37')).toBe(0.37);
  expect(parsePercent(' 37,5 % ')).toBe(0.375);
  expect(parsePercent('100％')).toBe(1);
  expect(parsePercent('３７．５％')).toBe(0.375);
  expect(parsePercent('３７。５')).toBe(0.375);
  expect(parsePercent('37.')).toBe(0.37); // on the way to 37.5
  for (const bad of ['', 'abc', '-1', '101', '1e2', '１２８％', '3 7']) expect(parsePercent(bad)).toBeNull();
});
