import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { endInset, pageRoom, READER_BAR_PX, READER_FOOTER_PX, startInset } from './bars';

it('the heights are those of the style sheets', () => {
  const height = (file: string, token: string) =>
    Number(new RegExp(`${token}: (\\d+)px;`).exec(readFileSync(`src/${file}`, 'utf8'))![1]);
  expect(height('ui/tokens.css', '--titlebar-h')).toBe(READER_BAR_PX);
  expect(height('features/reader/ReaderChrome.module.css', '--reader-footer-h')).toBe(READER_FOOTER_PX);
});

it('the ends of a book in scroll flow, and every page while the bars are kept, have room for them', () => {
  expect([0, 40, 150].map(startInset)).toEqual([40, 40, 150]);
  expect([0, 40, 150].map(endInset)).toEqual([48, 48, 150]);
  expect([0, 44, 150].map((y) => pageRoom(y, true))).toEqual([
    { top: 40, bottom: 48 },
    { top: 44, bottom: 48 },
    { top: 150, bottom: 150 },
  ]);
  expect(pageRoom(0, false)).toEqual({ top: 0, bottom: 0 });
});
