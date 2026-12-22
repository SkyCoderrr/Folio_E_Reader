/**
 * The char offset of a reading position at a picture. A picture has no characters, so it shares the
 * offset of the text below it. Where the contents start a chapter between the two, that offset would
 * count a picture that ends one chapter to the next: it then goes with the last character above it.
 */
import { mediaAt, offsetOfBoundary, sideOf, type SectionText } from './flow/sectionText';

/** Finds the target of a contents entry in its section; a number or null is the section's start. */
export type ContentsAnchor = (doc: Document) => Element | Range | number | null;

/** Whether an anchor stands after the position; at or above it, the position is inside its chapter. */
const isAhead = (at: Range, anchor: Element | Range): boolean =>
  'nodeType' in anchor
    ? sideOf(at, anchor) > 0
    : at.comparePoint(anchor.startContainer, anchor.startOffset) > 0;

/** `offset`: that of the text at or below `at`. `anchors`: where the contents enter this section. */
export function pictureOffset(at: Range, offset: number, text: SectionText, anchors: () => readonly ContentsAnchor[]): number {
  const doc = at.startContainer.ownerDocument;
  if (offset <= 0 || !doc || !mediaAt(at)) return offset;
  let ahead = false;
  for (const find of anchors()) {
    const anchor = find(doc);
    if (!anchor || typeof anchor === 'number') continue;
    const start = 'nodeType' in anchor ? offsetOfBoundary(text, anchor, 0) : offsetOfBoundary(text, anchor.startContainer, anchor.startOffset);
    if (start !== offset) continue;
    if (!isAhead(at, anchor)) return offset;
    ahead = true;
  }
  return ahead ? offset - 1 : offset;
}
