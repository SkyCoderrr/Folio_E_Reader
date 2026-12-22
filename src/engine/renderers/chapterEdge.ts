/**
 * Showing the end of a chapter that does not end with its section: another chapter goes on below
 * it in the same file, or the section it ends with is not the one it starts in (Renderer.goToChapterEnd).
 */
import type { BookSource } from '../book/BookSource';
import type { SectionFrame } from './flow/sectionFrame';
import { firstContentFrom, mediaOf, offsetOfBoundary, rangeAtOffset, rangeBefore, sectionString, sideOf } from './flow/sectionText';

/** Where a chapter starts, and so where the one before it ends. */
export interface ChapterEdge {
  index: number;
  /** Contents href of the entry inside the section; null = the start of the section. */
  href: string | null;
}

/** The section a chapter ends in; `end`: where the next one starts, null at the end of the book. */
export const endSection = (end: ChapterEdge | null, sections: number): number =>
  !end ? sections - 1 : end.href ? end.index : end.index - 1;

/** The place in a mounted section a chapter starts at; null when it is the start of the section. */
export function edgeTarget(book: BookSource | null, edge: ChapterEdge, frame: SectionFrame): Element | Range | null {
  if (!edge.href || !frame.doc) return null;
  return book?.resolveHref(edge.href)?.anchor?.(frame.doc) ?? null;
}

const startOf = (target: Element | Range): Range => {
  if ('nodeType' in target) return rangeBefore(target);
  const r = target.cloneRange();
  r.collapse(true);
  return r;
};

/** The first text or picture of the chapter: the reading position when all of it is in view. */
export function firstOf(frame: SectionFrame, target: Element | Range | null): Range | null {
  const text = frame.text();
  if (!frame.doc || !text) return null;
  return firstContentFrom(frame.doc, text, target ? startOf(target) : rangeBefore(frame.doc.body ?? frame.doc.documentElement));
}

/** The last text and the last picture before `target`: one of them is what the chapter ends with. */
export function lastBefore(frame: SectionFrame, target: Element | Range): (Range | Element)[] {
  const text = frame.text();
  if (!frame.doc || !text) return [];
  const at = startOf(target);
  const before = sectionString(text).slice(0, offsetOfBoundary(text, at.startContainer, at.startOffset)).trimEnd();
  const picture = mediaOf(frame.doc).findLast((el) => sideOf(at, el) < 0);
  return [...(before ? [rangeAtOffset(frame.doc, text, before.length - 1)] : []), ...(picture ? [picture] : [])];
}
