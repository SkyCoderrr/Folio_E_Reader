import { expect, it } from 'vitest';
import type { Bookmark } from '@contract/types';
import { bookmarkExcerpt, bookmarkRows } from './bookmarkRows';

it('the excerpt does not repeat the chapter heading, whatever spaces it is set with', () => {
  const label = '第一回 靈根育孕源流出';
  expect(bookmarkExcerpt('第一回\u3000靈根育孕源流出', label)).toBe('');
  expect(bookmarkExcerpt('第一回\u3000\n 靈根育孕源流出  詩曰：混沌未分', label)).toBe('詩曰：混沌未分');
  expect(bookmarkExcerpt('詩曰：混沌未分', label)).toBe('詩曰：混沌未分');
  expect(bookmarkExcerpt('I think so', 'I')).toBe('I think so'); // a word, not the heading
  expect(bookmarkExcerpt('Chapter Onely', 'Chapter One')).toBe('Chapter Onely');
  expect(bookmarkExcerpt(null, label)).toBe('');
});

it('a row is named by its place, else by the title saved with it', () => {
  const row = { id: '1', locator: {}, chapterTitle: 'Saved', snippet: 'text', progress: 0.2, createdAt: 0 } as Bookmark;
  expect(bookmarkRows([row], () => 'Here')[0]).toMatchObject({ label: 'Here', excerpt: 'text' });
  expect(bookmarkRows([row], () => null)[0]!.label).toBe('Saved');
  expect(bookmarkRows([{ ...row, chapterTitle: null }], () => null)[0]!.label).toBe('Bookmark');
});

it('bookmarks of older versions lose the half words at their ends; those saved now stay as they are', () => {
  const shown = (snippet: string, saved = snippet, label = 'Seven') =>
    bookmarkRows([{ locator: { snippet }, snippet: saved, createdAt: 0 } as Bookmark], () => label)[0]!.excerpt;
  expect(shown('n tone, “For the Duchess. An inv')).toBe('…tone, “For the Duchess. An…');
  expect(shown('bit coming to look for her, and ')).toBe('…coming to look for her, and…');
  expect(shown('Alice was beginning to get very.')).toBe('Alice was beginning to get very.…');
  expect(shown('The end.')).toBe('The end.');
  expect(shown('詩曰：混沌未分天地亂，茫茫渺渺無人見。自從盤古破鴻濛，開闢從茲清濁')).toMatch(/^詩曰.*清濁…$/);
  expect(shown('CHAPTER XII. Alice’s Evidence an', undefined, 'CHAPTER XII. Alice’s Evidence and More')).toBe('');
  expect(shown('n tone, “For the Duchess. An inv', '…in tone, “For the Duchess.')).toBe('…in tone, “For the Duchess.');
});
