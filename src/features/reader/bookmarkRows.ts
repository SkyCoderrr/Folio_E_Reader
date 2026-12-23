import type { Bookmark, Locator } from '@contract/types';
import { SNIPPET_CHARS } from '../../engine/renderers/flow/textOffsets';
import type { BookmarkRowData } from '../toc/TocSidebar';

const oneLine = (text: string): string => text.replace(/\s+/gu, ' ').trim();
/** Shorter labels ("I", "12") are also ordinary words that a sentence can start with. */
const MIN_LABEL = 3;

/** A page that starts with its chapter's heading would say the same thing twice. */
export function bookmarkExcerpt(snippet: string | null, label: string): string {
  const text = oneLine(snippet ?? '');
  const heading = oneLine(label);
  if (text === heading || (text.endsWith('…') && heading.startsWith(text.slice(0, -1)))) return '';
  return heading.length >= MIN_LABEL && text.startsWith(`${heading} `) ? text.slice(heading.length + 1) : text;
}

/**
 * Bookmarks of older versions carry the first 32 characters of the place itself, cut anywhere. What
 * may be half a word at either end is left out.
 */
function wholeWords(cut: string): string {
  let text = cut;
  if (cut.length >= SNIPPET_CHARS - 1) {
    const space = /[\p{L}\p{N}]$/u.test(cut) ? cut.lastIndexOf(' ') : -1;
    text = `${(space > cut.length / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  return text.replace(/^\p{Ll}[\p{L}\p{M}'’-]*[^\p{L}\p{N}]* (?=.)/u, '…');
}

/** What the Bookmarks list shows. `chapterOf`: the chapter a place is in by the present contents. */
export function bookmarkRows(
  bookmarks: readonly Bookmark[],
  chapterOf: (at: Locator) => string | null,
): BookmarkRowData[] {
  return bookmarks.map((b) => {
    // Named by where it is: titles saved by older versions can be those of another chapter.
    const label = chapterOf(b.locator) || b.chapterTitle || 'Bookmark';
    return {
      id: b.id,
      label,
      excerpt: bookmarkExcerpt(b.snippet && b.snippet === b.locator.snippet ? wholeWords(b.snippet) : b.snippet, label),
      progress: b.progress,
      createdAt: new Date(b.createdAt).toISOString(),
    };
  });
}
