import type { Locator, TxtManifest } from '@contract/types';
import type { BookSource } from '../../../engine/book/BookSource';
import { readSection } from '../../../engine/book/readSection';
import { createTxtLocatorBridge } from '../../../engine/book/txtSource';
import { beforeEnd, bookProgress } from '../../../engine/renderers/flow/flowMath';
import { buildSectionText, sectionString } from '../../../engine/renderers/flow/sectionText';
import { findNearestSnippet } from '../../../engine/renderers/flow/textOffsets';

/**
 * Where a place of the earlier pages of a TXT is on its new ones, for what the backend did not move
 * because it was written after the pages were made. The offset in the whole text leads near it (pages
 * leave out spaces), its words say where exactly. Without its words in sight it is another text, or
 * the words run over a new chapter start: null, unless the offset can be relied on (`sameText`).
 */
export async function placeOnNewPages(
  source: BookSource,
  manifest: TxtManifest,
  at: Locator,
  sameText: boolean,
): Promise<Locator | null> {
  const global = at.globalCharOffset;
  if (global === null || global > manifest.totalChars) return null;
  const bridge = createTxtLocatorBridge(manifest);
  const near = bridge.fromGlobalCharOffset!(global);
  if (!near) return null;
  const place = (sectionIndex: number, charOffset: number, length: number): Locator => ({
    ...at,
    sectionIndex,
    charOffset,
    globalCharOffset: bridge.globalCharOffset!(sectionIndex, charOffset),
    progress: at.progress >= 1 ? at.progress : beforeEnd(bookProgress(bridge.sectionChars!()!, sectionIndex, charOffset / Math.max(1, length))),
  });
  // Left-out spaces make an offset too small, so the next section comes before the one above.
  for (const index of [near.sectionIndex, near.sectionIndex + 1, near.sectionIndex - 1]) {
    if (!source.sections[index]) continue;
    const text = buildSectionText(await readSection(source, index));
    const expected = index === near.sectionIndex ? near.charOffset : index > near.sectionIndex ? 0 : text.total;
    const found = findNearestSnippet(sectionString(text), at.snippet, expected);
    if (found >= 0) return place(index, found, text.total);
  }
  return sameText ? place(near.sectionIndex, near.charOffset, manifest.sections[near.sectionIndex]!.chars) : null;
}
