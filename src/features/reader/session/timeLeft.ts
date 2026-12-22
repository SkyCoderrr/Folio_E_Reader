import type { Locator } from '@contract/types';
import { formatTimeLeft } from '../../stats/format';
import type { TocReading, TocSpan } from '../../toc/tocModel';

export interface TimeLeft {
  /**
   * "12 min left in chapter"; null while the speed is unknown, without a chapter, at the end, and in
   * the last chapter, where it would only repeat the book's.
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
  totalChars: number;
  spans: readonly TocSpan[];
  reading: TocReading;
}): TimeLeft {
  const { charsPerMin, position, totalChars, spans, reading } = input;
  if (!charsPerMin || !position || totalChars <= 0 || position.progress >= 1) return NO_TIME_LEFT;
  const until = (end: number) =>
    formatTimeLeft((Math.max(0, end - position.progress) * totalChars * 60_000) / charsPerMin);
  const span = reading.currentKey ? spans.find((s) => s.key === reading.currentKey) : undefined;
  return {
    chapter: span && span.to < 1 ? `${until(span.to)} left in chapter` : null,
    book: `${until(1)} left in book`,
  };
}
