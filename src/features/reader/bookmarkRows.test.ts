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
