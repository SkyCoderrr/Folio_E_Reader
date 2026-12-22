/**
 * Whether a place in a TXT can be the one that is remembered, now that the text is divided anew.
 *
 * The file never changes, so what is remembered is a place in the whole of it: where its section
 * began, and how far into that the place was. The first is exact. The second is counted on the page,
 * which leaves out line ends and indents, so counted from another start it comes out a little
 * different: by no more than what the pages leave out on the way. Text that stands in the file twice
 * looks the same in both places; this is what tells them apart, if they are further from each other
 * than that.
 */
import type { BookSource } from './BookSource';

export interface TxtPlace {
  /** Where its section begins in the file, in UTF-16 units. */
  from: number;
  /** The place itself: `from` and the offset on the page of the section. */
  at: number;
}

/** "Preface" and "Part 123" are on the page of a section, and not in the file. */
const HEADING_CHARS = 12;

/** How the text is divided: where each section begins, and at the end how long all of it is. */
export function divisionOf(source: BookSource): number[] {
  const starts = [0];
  for (const { size } of source.sections) starts.push(starts.at(-1)! + size);
  return starts;
}

const clampTo = (max: number, n: number) => Math.min(max, Math.max(0, n));

/** An offset on the page of a section, as a place in the file. */
export function inTxt(starts: readonly number[], section: number, offset: number): TxtPlace {
  const from = starts[section] ?? 0;
  return { from, at: from + clampTo((starts[section + 1] ?? from) - from, offset) };
}

/**
 * The place an old progress stands for, `offset` into its section. Null when it was one in a text of
 * another length: then it was decoded in another way, and nothing is certain about places in it.
 */
export function rememberedPlace(
  starts: readonly number[],
  progress: number,
  offset: number,
): TxtPlace | null {
  const exact = progress * starts.at(-1)!;
  const at = Math.round(exact);
  return Math.abs(exact - at) < 1e-3 ? { from: Math.max(0, at - offset), at } : null;
}

function sectionAt(starts: readonly number[], at: number): number {
  const next = starts.findIndex((start) => start > at);
  return Math.max(0, (next < 0 ? starts.length - 1 : next) - 1);
}

/** How much text the page of a section has. */
export interface PageSize {
  /** All of it: what the section has more in the file is left out. */
  chars: number;
  /** Without the white space. */
  inked: number;
}

/**
 * With the same paragraphs only what is left out between the two starts makes a difference.
 * `relined`: lines may be joined in another way than when the place was counted. Then it can be all
 * the way to the place, and a line end that was left out can be a space now: any of those on the page.
 */
export function canBe(
  was: TxtPlace,
  now: TxtPlace,
  starts: readonly number[],
  pages: readonly PageSize[],
  relined: boolean,
): boolean {
  const from = Math.min(was.from, now.from);
  const to = relined ? Math.max(was.at, now.at) : Math.max(was.from, now.from);
  let leftOut = HEADING_CHARS;
  for (let i = sectionAt(starts, from); from < to && i < pages.length && starts[i]! < to; i++) {
    const { inked, chars } = pages[i]!;
    leftOut += Math.max(0, starts[i + 1]! - starts[i]! - (relined ? inked : chars));
  }
  return Math.abs(was.at - now.at) <= leftOut;
}
