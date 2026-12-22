import type { Locator } from '@contract/types';
import type { TocItem } from '../../../engine/book/BookSource';
import { isBookEnd } from '../../../engine/renderers/flow/flowAnchor';
import { beforeEnd, bookProgress, locateProgress } from '../../../engine/renderers/flow/flowMath';
import { classifyToc, tocLabelAt, type TocPosition, type TocSpan } from '../../toc/tocModel';

/** What naming a place in the book needs. */
export interface BookMap {
  toc: TocItem[];
  spans: readonly TocSpan[];
  /** Chapter label per section, for the time before the entries inside a section are located. */
  labels: readonly (string | null)[];
}

/**
 * The chapter a place is in: the contents entry that contains it, not the first one of its file
 * (an EPUB file can hold several chapters). Front matter before the first entry has no name; only
 * a book without any contents falls back to counting its sections.
 */
export function chapterAt(map: BookMap, at: TocPosition | null): string | null {
  if (!at) return null;
  const { currentKey } = classifyToc(map.spans, at);
  const label = (currentKey && tocLabelAt(map.toc, currentKey)) || map.labels[at.sectionIndex];
  if (label) return label;
  return map.toc.length || map.labels.length < 2 ? null : `Section ${at.sectionIndex + 1}`;
}

const clamp = (p: number) => (Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0);

/** A fraction of the book as a contents position. `weights`: chars (or sizes) per section. */
export function positionAt(weights: readonly number[], progress: number): TocPosition {
  const { index, fraction } = locateProgress(weights, clamp(progress));
  return {
    sectionIndex: Math.max(0, index),
    charOffset: Math.round(fraction * (weights[index] ?? 0)),
    progress: clamp(progress),
  };
}

/**
 * A fraction of the book as a jump target. It carries no text evidence, so the renderer goes by its
 * progress within the section that holds it (locatorAttempts); 1 is the end of the book.
 */
export function locatorAt(weights: readonly number[], progress: number): Locator {
  return {
    sectionIndex: positionAt(weights, progress).sectionIndex,
    cfi: null,
    charOffset: 0,
    globalCharOffset: null,
    progress: clamp(progress),
    snippet: '',
  };
}

/** The progress of a remembered place in the current weights; the end of the book stays the end. */
export function progressOf(
  weights: readonly number[],
  at: Pick<Locator, 'sectionIndex' | 'charOffset' | 'progress'> & Partial<Pick<Locator, 'cfi' | 'snippet'>>,
): number {
  if (isBookEnd({ progress: at.progress, cfi: at.cfi ?? null, snippet: at.snippet ?? '' })) return 1;
  const own = weights[at.sectionIndex] ?? 0;
  return beforeEnd(bookProgress(weights, at.sectionIndex, own > 0 ? at.charOffset / own : 0));
}

/**
 * Where chapters start, as book fractions, for the marks on the progress bar. `room`: how far apart
 * marks have to be to stay marks; closer to each other, or to an end of the bar (front matter of a
 * few lines), they only make it look broken.
 */
export function chapterTicks(spans: readonly TocSpan[], room: number): number[] {
  const starts = (rows: readonly TocSpan[]) =>
    [...new Set(rows.filter((s) => s.start !== null).map((s) => s.from))]
      .filter((f) => f >= room && f <= 1 - room)
      .sort((a, b) => a - b);
  const apart = (all: number[]) => {
    const kept: number[] = [];
    for (const f of all) if (!kept.length || f - kept.at(-1)! >= room) kept.push(f);
    return kept;
  };
  const max = Math.floor(1 / room);
  const all = starts(spans);
  if (all.length <= max) return apart(all);
  const top = starts(spans.filter((s) => !s.key.includes('.')));
  return top.length <= max ? apart(top) : []; // too many to tell apart: a plain bar
}
