import type { Bookmark, Locator } from '@contract/types';

const samePlace = (a: Locator, b: Locator): boolean =>
  a.globalCharOffset !== null && b.globalCharOffset !== null
    ? a.globalCharOffset === b.globalCharOffset
    : a.sectionIndex === b.sectionIndex && a.charOffset === b.charOffset;

/**
 * The bookmarks of the page on screen: every one whose line is visible, so the bookmark button and
 * Ctrl+D never stack a second one on a page that already shows one. A page without visible text
 * (a picture) has no line to look for; there the exact place decides.
 */
export function bookmarksInView(
  rows: readonly Bookmark[],
  here: Locator | null,
  visible: (at: Locator) => boolean,
): Bookmark[] {
  return rows.filter((row) => (here && samePlace(row.locator, here)) || visible(row.locator));
}
