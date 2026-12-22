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

/** About a line: a view this far into a chapter begins with its heading. */
const OPENING_CHARS = 60;

/**
 * At the end of the book the view can begin with the last lines of one chapter and hold all of the
 * next: a short last one, or the right page of a spread. The reader is at the end of the last one
 * then. Unless the view begins with a heading: they went to that chapter.
 */
function placeOf(spans: readonly TocSpan[], at: TocPosition, sections: number): TocPosition {
  if (at.progress < 1) return at;
  const { currentKey } = classifyToc(spans, at);
  const here = spans.find((s) => s.key === currentKey);
  const start = here ? (here.start === at.sectionIndex ? here.offset : -Infinity) : 0;
  if ((at.charOffset ?? 0) - start < OPENING_CHARS) return at;
  return { sectionIndex: sections - 1, charOffset: Infinity, progress: 1 };
}

export function chapterBounds(spans: readonly TocSpan[], position: TocPosition, sections: number): ChapterBounds {
  const at = placeOf(spans, position, sections);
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
