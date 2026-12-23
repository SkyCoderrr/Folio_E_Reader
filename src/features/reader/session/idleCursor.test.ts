// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hideIdleCursor } from './idleCursor';

let host: HTMLElement;
let stop: () => void;
const section = () => {
  const frame = document.createElement('iframe');
  host.append(frame);
  frame.dispatchEvent(new Event('load'));
  return frame.contentDocument!;
};
const hidden = (doc: Document) => !!doc.getElementById('er-idle-cursor');
const point = (target: EventTarget, type: string, screenX: number) =>
  target.dispatchEvent(new MouseEvent(type, { screenX, bubbles: true }));
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div></div>';
  host = document.body.firstElementChild as HTMLElement;
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

it('hides the resting pointer over the text; keys, moving text and new sections leave it hidden', () => {
  const doc = section();
  stop = hideIdleCursor(host, 1500);
  point(doc, 'pointermove', 10);
  vi.advanceTimersByTime(1400);
  expect([host.style.cursor, hidden(doc)]).toEqual(['', false]);
  vi.advanceTimersByTime(100);
  expect([host.style.cursor, hidden(doc)]).toEqual(['none', true]);
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'PageDown' }));
  point(doc, 'pointermove', 10); // the text went by under it
  expect(host.style.cursor).toBe('none');
  expect([hidden(section()), host.style.cursor]).toEqual([true, 'none']);
});

it('moving or pressing the mouse brings it back, over the book and over the app', () => {
  const doc = section();
  stop = hideIdleCursor(host, 1500);
  for (const [target, type, x] of [[doc, 'pointermove', 20], [window, 'pointermove', 30], [doc, 'pointerdown', 30]] as const) {
    vi.advanceTimersByTime(1500);
    expect(hidden(doc)).toBe(true);
    point(target, type, x);
    expect([host.style.cursor, hidden(doc)]).toEqual(['', false]);
  }
  vi.advanceTimersByTime(1500);
  stop();
  expect([host.style.cursor, hidden(doc)]).toEqual(['', false]);
});
