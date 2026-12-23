import type { Bookmark, Locator } from '@contract/types';

/**
 * A picture has no characters: it shares its offset with the text below it and with the next
 * picture. Only the CFI tells them apart, where there is one: never in a TXT, nor in a bookmark of
 * the end of a book that closes with pictures. That end is a place of its own, unless the CFI of the
 * picture shown there is known (Renderer.getAnchorCfi).
 */
export const samePlace = (a: Locator, b: Locator): boolean =>
  a.cfi && b.cfi
    ? a.cfi === b.cfi
    : (a.globalCharOffset !== null && b.globalCharOffset !== null
        ? a.globalCharOffset === b.globalCharOffset
        : a.sectionIndex === b.sectionIndex && a.charOffset === b.charOffset) &&
      (a.progress >= 1 === b.progress >= 1 || !!a.snippet || !!b.snippet);

/** One name for one place, for the messages about it. */
export const placeKey = ({ cfi, globalCharOffset, sectionIndex, charOffset }: Locator): string =>
  cfi ?? String(globalCharOffset ?? `${sectionIndex}:${charOffset}`);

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
