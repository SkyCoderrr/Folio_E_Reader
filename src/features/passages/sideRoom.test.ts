import { expect, it } from 'vitest';
import { sideRoom, TAB_PX, type PageLayout } from './sideRoom';

const at = (width: number, more: Partial<PageLayout> = {}) =>
  sideRoom({ width, pages: 1, pageGapPx: 48, marginXPx: 48, maxLineWidthPx: 720, ...more });
/** From the text to the card. The text ends at (width + 720) / 2. */
const gap = (width: number) => {
  const room = at(width);
  return room.for === 'card' ? (width - 720) / 2 - room.width - room.right : null;
};

it('takes the free margin, up to a comfortable width', () => {
  expect(at(1280)).toEqual({ for: 'card', width: 240, right: 16 });
  expect(at(1920)).toMatchObject({ for: 'card', width: 360 });
  expect(at(2560, { pages: 2 })).toMatchObject({ for: 'card' });
});

it('stands beside the text, not at the edge of a wide window', () => {
  expect([1280, 1520, 1600, 1920, 2560, 3840].map(gap)).toEqual([24, 24, 56, 56, 56, 56]);
});

it('says there is no room rather than cover the text or be too narrow to read', () => {
  expect(at(480).for).toBe('tab');
  expect(at(980).for).toBe('tab'); // 1280 with the sidebar open
  expect(at(1280, { pages: 2 }).for).toBe('tab');
  expect(at(1920, { maxLineWidthPx: null }).for).toBe('tab');
});

it('has no tab in a margin that is narrower than one', () => {
  for (const pages of [1, 2] as const)
    for (let marginXPx = 0; marginXPx < TAB_PX; marginXPx++)
      for (const width of [480, 1280, 2560])
        expect(at(width, { pages, marginXPx, maxLineWidthPx: null }).for).toBe('nothing');
  expect(at(480, { marginXPx: 32 }).for).toBe('tab');
});
