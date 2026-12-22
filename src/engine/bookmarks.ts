// @ts-expect-error -- pinned foliate JavaScript has no declarations (ADR-001)
import * as CFI from '../../vendor/foliate-js/epubcfi.js';
import type { Bookmark } from '@contract/types';

/** Pictures share an offset with the text below them (bookmarksInView): the CFI has their order. */
function compareCfi(a: string | null, b: string | null): number {
  if (!a || !b || a === b) return 0;
  try {
    return CFI.compare(a, b) as number;
  } catch {
    return 0;
  }
}
/** Reading order is independent of rounded progress and bookmark creation time. */
export function sortBookmarks(rows: readonly Bookmark[]): Bookmark[] {
  return [...rows].sort((a, b) => a.locator.sectionIndex - b.locator.sectionIndex ||
    a.locator.charOffset - b.locator.charOffset || compareCfi(a.locator.cfi, b.locator.cfi) ||
    a.createdAt - b.createdAt || a.id.localeCompare(b.id, 'en', { numeric: true }));
}
