import { describe, expect, it } from 'vitest';
import { placeBeside, placeOver, type Box } from './beside';

const area: Box = { left: 8, top: 48, right: 792, bottom: 592 };
const bar = { width: 220, height: 42 };
const line = (left: number, top: number, right: number): Box => ({
  left,
  top,
  right,
  bottom: top + 24,
});
const covers = (at: { left: number; top: number }, size: typeof bar, b: Box) =>
  at.left < b.right &&
  at.left + size.width > b.left &&
  at.top < b.bottom &&
  at.top + size.height > b.top;

describe('where a bar for a passage goes', () => {
  it('is centred above the first line', () => {
    expect(placeBeside([line(300, 200, 500), line(100, 230, 700)], bar, area)).toEqual({
      side: 'above',
      left: 290,
      top: 148,
    });
  });
  it('is below the last line where the title bar comes down', () => {
    expect(placeBeside([line(300, 60, 500), line(100, 90, 300)], bar, area)).toMatchObject({
      side: 'below',
      left: 90,
      top: 124,
    });
  });
  it('stays in the window at its edges', () => {
    expect(placeBeside([line(10, 200, 40)], bar, area)!.left).toBe(8);
    expect(placeBeside([line(760, 200, 790)], bar, area)!.left).toBe(792 - 220);
  });
  it('goes beside a passage that fills the height', () => {
    const lines = Array.from({ length: 20 }, (_, i) => line(20, 50 + i * 27, 400));
    expect(placeBeside(lines, bar, area)).toMatchObject({ side: 'right', left: 410 });
  });
  it('is nowhere when the passage fills the page', () => {
    const lines = Array.from({ length: 20 }, (_, i) => line(20, 50 + i * 27, 780));
    expect(placeBeside(lines, bar, area)).toBeNull();
    expect(placeBeside([], bar, area)).toBeNull();
  });
  it('covers no line of a passage that runs on in the second column', () => {
    // It ends at the foot of the left page and goes on at the top of the right one.
    const lines = [line(40, 560, 380), line(420, 50, 760), line(420, 80, 600)];
    const at = placeBeside(lines, bar, area)!;
    expect(lines.some((l) => covers(at, bar, l))).toBe(false);
  });
  it('is at the click, or at the lower edge, when the passage fills the page', () => {
    expect(placeOver({ x: 400, y: 300 }, bar, area)).toEqual({ side: 'over', left: 290, top: 238 });
    expect(placeOver({ x: 20, y: 60 }, bar, area)).toEqual({ side: 'over', left: 8, top: 48 });
    expect(placeOver(null, bar, area)).toEqual({ side: 'over', left: 290, top: 550 });
  });
});
