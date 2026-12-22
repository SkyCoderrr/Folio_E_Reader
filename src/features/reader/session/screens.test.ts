import { expect, it, vi } from 'vitest';
import type { Locator } from '@contract/types';
import { SessionTracker } from '../../../engine/sessionTracker';
import { isCjk, screenChars, type ScreenShape } from './screens';

const base: ScreenShape = {
  widthPx: 1280, heightPx: 800, pages: 1, fontSizePx: 18, lineHeightPx: 30.6, marginXPx: 48,
  maxLineWidthPx: 720, cjk: false,
};
const at = (n: number): Locator => ({
  sectionIndex: 0, charOffset: n, globalCharOffset: n, cfi: null, progress: n / 200_000, snippet: '',
});

/** Characters counted when `turns` pages of `chars` are turned, as ReaderSession feeds the tracker. */
async function counted(shape: ScreenShape, chars: number, turns = 10) {
  let now = 0;
  const save = vi.fn(async () => undefined);
  const tracker = new SessionTracker('book', 30_000, save, () => now);
  tracker.relocate(at(0), 1);
  for (let i = 1; i <= turns; i++) {
    now += 20_000;
    tracker.activity();
    tracker.relocate(at(i * chars), screenChars(shape) * 1.5);
  }
  await tracker.flush();
  return (save.mock.calls as unknown as [{ charsRead: number }][])[0]![0].charsRead;
}

// Measured in the running app, Alice's Adventures in Wonderland at 800 px high: 1140 to 1430
// characters a screen. The old estimate (every letter one em wide) dropped most of these turns.
it('counts full screens of English as reading', async () => {
  expect(await counted({ ...base, widthPx: 700 }, 1230)).toBe(12_300);
  expect(await counted(base, 1430)).toBe(14_300);
  expect(await counted({ ...base, pages: 2 }, 1300)).toBe(13_000);
});
it('counts full screens of Chinese, and does not count several screens at once in either', async () => {
  const cjk = { ...base, cjk: true };
  expect(await counted(cjk, screenChars(cjk))).toBe(10 * screenChars(cjk));
  expect(await counted(cjk, 2 * screenChars(cjk))).toBe(0);
  expect(await counted(base, 2 * screenChars(base))).toBe(0);
});
it('takes the script from the language, else from the text', () => {
  expect(isCjk('zh-Hans', '')).toBe(true);
  expect(isCjk(null, '第一回')).toBe(true);
  expect(isCjk('en', 'Down the rabbit hole')).toBe(false);
});
