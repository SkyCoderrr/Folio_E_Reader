import { expect, it } from 'vitest';
import { cardWidth, type PageLayout } from './sideRoom';

const at = (width: number, more: Partial<PageLayout> = {}) =>
  cardWidth({ width, pages: 1, pageGapPx: 48, marginXPx: 48, maxLineWidthPx: 720, ...more });

it('takes the free margin, up to a comfortable width', () => {
  expect(at(1280)).toBe(240);
  expect(at(1920)).toBe(360);
  expect(at(2560, { pages: 2 })).toBeGreaterThanOrEqual(208);
});

it('says there is no room rather than cover the text or be too narrow to read', () => {
  expect(at(480)).toBeNull();
  expect(at(980)).toBeNull(); // 1280 with the sidebar open
  expect(at(1280, { pages: 2 })).toBeNull();
  expect(at(1920, { maxLineWidthPx: null })).toBeNull();
});
