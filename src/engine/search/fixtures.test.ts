// @vitest-environment jsdom
/** Real books: every hit's locator leads back to the text that was looked for. */
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { epubSource } from '../book/epubSource';
import { resolveCharOffset } from '../locator';
import { BookSearcher, foldQuery, type SearchHit } from '.';

beforeEach(() => vi.stubGlobal('Blob', NodeBlob)); // zip.js needs stream()
afterEach(() => vi.unstubAllGlobals());

it.each([
  ['alice.epub', 'RABBIT-HOLE', 5, 'CHAPTER I. Down the Rabbit-Hole'],
  ['alice.epub', "you're mad", 2, 'CHAPTER VI. Pig and Pepper'],
  ['xiyouji-ch1-3.epub', '石猴', 8, '第一回'],
] as const)('%s: %s', async (name, query, count, chapter) => {
  const file = new NodeFile([await readFile(`tests/fixtures/${name}`)], name) as unknown as File;
  const book = await epubSource(file, { viewport: { width: 1200, height: 800 } });
  const searcher = new BookSearcher(book);
  const hits: SearchHit[] = [];
  for await (const batch of searcher.search(query)) {
    expect(batch.failed).toBe(false);
    hits.push(...(await searcher.describe(batch.matches)));
  }
  expect(hits).toHaveLength(count);
  expect(hits.some((h) => h.chapter?.startsWith(chapter))).toBe(true);
  for (const h of hits) {
    const doc = await book.sections[h.locator.sectionIndex]!.createDocument();
    const at = resolveCharOffset(doc, h.locator.charOffset);
    at.setEnd(at.startContainer, at.startOffset + h.length);
    expect(foldQuery(at.toString())).toBe(foldQuery(query));
    expect(h.excerpt.before + h.excerpt.match + h.excerpt.after).toContain(
      at.toString().replace(/\s+/g, ' '),
    );
  }
  book.destroy();
});
