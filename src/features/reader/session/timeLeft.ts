import type { Locator } from '@contract/types';
import { textBefore } from '../../../engine/renderers/flow/flowMath';
import { formatTimeLeft } from '../../stats/format';
import type { TocReading, TocSpan } from '../../toc/tocModel';

export interface TimeLeft {
  /**
   * "12 min left in chapter"; null while the speed is unknown, without a chapter, where no text is
   * left, and in the last chapter, where it would only repeat the book's.
   */
  chapter: string | null;
  /** "3 h 5 min left in book". */
  book: string | null;
}
export const NO_TIME_LEFT: TimeLeft = { chapter: null, book: null };

/**
 * Reading time left at `charsPerMin`. The chapter is the entry the header shows (its span in the
 * table of contents), not the EPUB file it is stored in: one file can hold several chapters, and a
 * chapter can run over several files.
 */
export function timeLeft(input: {
  charsPerMin: number | null;
  position: Pick<Locator, 'progress'> | null;
  /** Text per section. */
  sectionChars: readonly number[];
  spans: readonly TocSpan[];
  reading: TocReading;
}): TimeLeft {
  const { charsPerMin, position, sectionChars, spans, reading } = input;
  if (!charsPerMin || !position || position.progress >= 1) return NO_TIME_LEFT;
  const read = textBefore(sectionChars, position.progress);
  const until = (end: number, where: string) => {
    const chars = Math.round(textBefore(sectionChars, end) - read);
    return chars > 0 ? `${formatTimeLeft((chars * 60_000) / charsPerMin)} left in ${where}` : null;
  };
  const span = reading.currentKey ? spans.find((s) => s.key === reading.currentKey) : undefined;
  return {
    chapter: span && span.to < 1 ? until(span.to, 'chapter') : null,
    book: until(1, 'book'),
  };
}
