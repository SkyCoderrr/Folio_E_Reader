import { expect, it } from 'vitest';
import type { TocItem } from '../../../engine/book/BookSource';
import { buildTocSpans } from '../../toc/tocModel';
import { chapterBounds } from './chapterBounds';

/** Hrefs are "section" or "section#offset". */
const spansOf = (toc: TocItem[], sections: number, pending = false) =>
  buildTocSpans(toc, {
    resolve: (href) => (href === 'x' ? null : Number(href.split('#')[0])),
    weights: Array.from({ length: sections }, () => 1000),
    chapterKey: (s, href) => `${s}${href}`,
    offsets: new Map(toc.flatMap((t) => [t, ...(t.subitems ?? [])]).filter((t) => t.href.includes('#')).map((t) => [t.href, Number(t.href.split('#')[1])])),
    pending,
  });
const items = (...hrefs: string[]): TocItem[] => hrefs.map((href) => ({ label: href, href }));
const at = (sectionIndex: number, charOffset = 0) => ({ sectionIndex, charOffset, progress: 0 });

it('several chapters in one file: each has its own start and end', () => {
  const spans = spansOf(items('0#0', '0#400', '0#700', '1#50', 'x'), 3);
  expect(chapterBounds(spans, at(0, 100), 3)).toEqual({ start: { index: 0, href: null }, end: { index: 0, href: '0#400' } });
  expect(chapterBounds(spans, at(0, 400), 3)).toEqual({ start: { index: 0, href: '0#400' }, end: { index: 0, href: '0#700' } });
  // The top of the second file still belongs to the chapter before.
  expect(chapterBounds(spans, at(1, 10), 3)).toEqual({ start: { index: 0, href: '0#700' }, end: { index: 1, href: '1#50' } });
  expect(chapterBounds(spans, at(2, 10), 3)).toEqual({ start: { index: 1, href: '1#50' }, end: null });
});

it('one chapter over many sections, as a long TXT chapter is', () => {
  const spans = spansOf(items('0', '1', '4'), 6);
  for (const section of [1, 2, 3])
    expect(chapterBounds(spans, at(section, 500), 6)).toEqual({ start: { index: 1, href: null }, end: { index: 4, href: null } });
  expect(chapterBounds(spans, at(5), 6)).toEqual({ start: { index: 4, href: null }, end: null });
});

it('front matter runs from the start of the book to the first entry; a part ends where its chapters begin', () => {
  const spans = spansOf([{ label: 'Part', href: '2', subitems: items('2#300', '3') }], 5);
  expect(chapterBounds(spans, at(1), 5)).toEqual({ start: { index: 0, href: null }, end: { index: 2, href: null } });
  expect(chapterBounds(spans, at(2, 10), 5)).toEqual({ start: { index: 2, href: null }, end: { index: 2, href: '2#300' } });
});

it('without contents, or before the entries of a file are located, the file is the chapter', () => {
  const file = { start: { index: 1, href: null }, end: { index: 2, href: null } };
  expect(chapterBounds([], at(1, 5), 3)).toEqual(file);
  expect(chapterBounds(spansOf(items('x'), 3), at(1, 5), 3)).toEqual(file);
  expect(chapterBounds(spansOf(items('0', '1#1', '1#500', '2'), 3, true), at(1, 700), 3)).toEqual(file);
  expect(chapterBounds([], at(2), 3).end).toBeNull();
});

it('a last chapter that shows whole at the end of the book is the one the reader is in', () => {
  const spans = spansOf(items('0', '1', '2'), 3);
  const end = (sectionIndex: number, charOffset: number) => ({ ...at(sectionIndex, charOffset), progress: 1 });
  const last = { start: { index: 2, href: null }, end: null };
  expect(chapterBounds(spans, end(1, 900), 3)).toEqual(last); // the last lines of chapter 2 are above it
  expect(chapterBounds(spans, end(2, 0), 3)).toEqual(last);
  // Not at the end of the book, or gone to a chapter that starts on the last screen: that one.
  expect(chapterBounds(spans, at(1, 900), 3).start).toEqual({ index: 1, href: null });
  expect(chapterBounds(spans, end(1, 0), 3)).toEqual({ start: { index: 1, href: null }, end: { index: 2, href: null } });
  // The last chapter inside the last file, seen from a heading that is itself inside a file.
  const inside = spansOf(items('0', '1#300', '1#800'), 2);
  expect(chapterBounds(inside, end(1, 700), 2)).toEqual({ start: { index: 1, href: '1#800' }, end: null });
  expect(chapterBounds(inside, end(1, 310), 2).start).toEqual({ index: 1, href: '1#300' });
  expect(chapterBounds([], end(1, 700), 3)).toEqual(last);
});
