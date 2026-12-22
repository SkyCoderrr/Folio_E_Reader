/**
 * Where the chapter the reader is in starts and ends, for Home and End. A chapter is what the
 * contents call one: several can share a file (EPUB fragments), and one can go on over many
 * sections (a long TXT chapter). Without contents, each section stands for a chapter.
 */
import type { ChapterEdge } from '../../../engine/renderers/chapterEdge';
import { classifyToc, type TocPosition, type TocSpan } from '../../toc/tocModel';

export interface ChapterBounds {
  start: ChapterEdge;
  /** Where the next chapter starts; null = this one ends with the book. */
  end: ChapterEdge | null;
}

/** An entry at the top of its section is the whole section's start, whatever comes before its anchor. */
const edgeOf = (s: TocSpan): ChapterEdge => ({ index: s.start!, href: s.offset > 0 ? s.href : null });

export function chapterBounds(spans: readonly TocSpan[], at: TocPosition, sections: number): ChapterBounds {
  const own = (): ChapterBounds => ({
    start: { index: at.sectionIndex, href: null },
    end: at.sectionIndex + 1 < sections ? { index: at.sectionIndex + 1, href: null } : null,
  });
  const reading = classifyToc(spans, at);
  // Where the entries of this file start in it is still being measured: the file has to do.
  if (reading.unsure) return own();
  const here = spans.find((s) => s.key === reading.currentKey);
  let next: TocSpan | null = null;
  let any = false;
  for (const s of spans) {
    if (s.start === null) continue;
    any = true;
    const after = here
      ? s.start > here.start! || (s.start === here.start && s.offset > here.offset)
      : s.start > at.sectionIndex || (s.start === at.sectionIndex && s.offset > (at.charOffset ?? 0));
    if (after && (!next || s.start < next.start! || (s.start === next.start && s.offset < next.offset))) next = s;
  }
  if (!any) return own();
  if (next?.unsure) next = { ...next, offset: 0 };
  return { start: here ? edgeOf(here) : { index: 0, href: null }, end: next && edgeOf(next) };
}
