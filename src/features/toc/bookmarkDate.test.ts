import { expect, it } from 'vitest';
import { bookmarkDate } from './TocSidebar';

it('a bookmark made this minute says "Just now", then the time counts', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const ago = (ms: number) => bookmarkDate(new Date(now - ms).toISOString(), now, 'en');
  expect(ago(0)).toBe('Just now');
  expect(ago(59_000)).toBe('Just now');
  expect(ago(60_000)).toBe('1 minute ago');
});
