import type { Locator, TxtManifest } from '@contract/types';
import type { BookSource } from '../../../engine/book/BookSource';
import { readSection } from '../../../engine/book/readSection';
import { createTxtLocatorBridge } from '../../../engine/book/txtSource';
import { beforeEnd, bookProgress } from '../../../engine/renderers/flow/flowMath';
import { buildSectionText, sectionString } from '../../../engine/renderers/flow/sectionText';
import { findNearestSnippet } from '../../../engine/renderers/flow/textOffsets';
import type { GoToTarget } from '../../../engine/renderers/Renderer';
import { locatorAt, progressOf } from './places';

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

/**
 * A place somebody was still on the way to when the pages of a TXT were replaced, for the renderer
 * to find on the new ones: by the offset in the whole text (and the words there, if it has any). A
 * place given as a fraction of the book, and any place in another decoding, is as far into the book.
 */
export function targetOnNewPages(
  target: GoToTarget,
  old: { source: BookSource; manifest: TxtManifest },
  manifest: TxtManifest,
): GoToTarget {
  const index = 'href' in target ? old.source.resolveHref(target.href)?.index : target.sectionIndex;
  if (index === undefined) return target;
  const at: Locator = 'href' in target
    ? { sectionIndex: index, charOffset: 0, globalCharOffset: old.manifest.sections[index]!.startChar, cfi: null, snippet: '',
        progress: progressOf(old.manifest.sections.map((s) => s.chars), { sectionIndex: index, charOffset: 0, progress: 0 }) }
    : target;
  const inText = at.globalCharOffset !== null || at.charOffset > 0 || at.snippet !== '';
  if (!inText || manifest.encoding !== old.manifest.encoding) return locatorAt(manifest.sections.map((s) => s.chars), at.progress);
  const globalCharOffset = at.globalCharOffset ?? createTxtLocatorBridge(old.manifest).globalCharOffset!(index, at.charOffset);
  return { ...at, globalCharOffset };
}
