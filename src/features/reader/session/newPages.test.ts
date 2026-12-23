// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Locator, TxtManifest } from '@contract/types';
import type { BookSource } from '../../../engine/book/BookSource';
import { placeOnNewPages, targetOnNewPages } from './newPages';

const pages = ['a'.repeat(90) + ' first words', 'second words ' + 'b'.repeat(87)];
const source = {
  sections: pages.map((text) => ({
    createDocument: async () => new DOMParser().parseFromString(`<p>${text}</p>`, 'text/html'),
  })),
} as unknown as BookSource;
// The file has 20 characters more per chapter than its pages show.
const manifest = {
  encoding: 'utf-8', totalChars: 240,
  sections: [{ startChar: 0, chars: 120, title: 'I' }, { startChar: 120, chars: 120, title: 'II' }],
} as unknown as TxtManifest;
const at = (globalCharOffset: number | null, snippet: string): Locator =>
  ({ sectionIndex: 7, charOffset: 3, globalCharOffset, cfi: null, progress: 0.4, snippet });

it('finds the words near the offset, also just past a new chapter start', async () => {
  expect(await placeOnNewPages(source, manifest, at(70, 'first words'), true)).toMatchObject({ sectionIndex: 0, charOffset: 91, globalCharOffset: 91 });
  const second = await placeOnNewPages(source, manifest, at(110, 'second words'), true);
  expect(second).toMatchObject({ sectionIndex: 1, charOffset: 0, globalCharOffset: 120, progress: 0.5 });
});
it('goes by the offset alone only in the same text', async () => {
  expect(await placeOnNewPages(source, manifest, at(150, 'words cut by a chapter'), true)).toMatchObject({ sectionIndex: 1, charOffset: 30 });
  expect(await placeOnNewPages(source, manifest, at(150, 'words cut by a chapter'), false)).toBeNull();
  expect(await placeOnNewPages(source, manifest, at(null, 'first words'), true)).toBeNull();
});

describe('a place somebody was on the way to', () => {
  const old = {
    source: { resolveHref: (href: string) => (href === 's1.html' ? { index: 1 } : null) } as unknown as BookSource,
    manifest: { encoding: 'utf-8', totalChars: 200, sections: [{ startChar: 0, chars: 50 }, { startChar: 50, chars: 150 }] } as TxtManifest,
  };
  const words = { ...at(null, 'some words'), sectionIndex: 1, charOffset: 80 };

  it('is found by the offset in the whole text', () => {
    expect(targetOnNewPages({ href: 's1.html' }, old, manifest)).toMatchObject({ globalCharOffset: 50, progress: 0.25 });
    expect(targetOnNewPages(words, old, manifest)).toMatchObject({ globalCharOffset: 130, snippet: 'some words' });
    expect(targetOnNewPages(at(70, 'first words'), old, manifest)).toEqual(at(70, 'first words'));
  });
  it('is as far into the book when it was given that way, or when the text is decoded anew', () => {
    const fraction = { ...at(null, ''), sectionIndex: 1, charOffset: 0, progress: 0.4 };
    expect(targetOnNewPages(fraction, old, manifest)).toEqual({ ...fraction, sectionIndex: 0 });
    const decoded: TxtManifest = { ...manifest, encoding: 'gb18030' };
    for (const target of [{ href: 's1.html' }, words, at(70, 'first words')])
      expect(targetOnNewPages(target, old, decoded)).toMatchObject({ globalCharOffset: null, snippet: '', charOffset: 0 });
    expect(targetOnNewPages({ href: 's1.html' }, old, decoded)).toMatchObject({ sectionIndex: 0, progress: 0.25 });
  });
});
