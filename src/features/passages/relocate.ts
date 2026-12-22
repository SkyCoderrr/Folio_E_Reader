/**
 * Finds a kept passage again after its text was divided anew (a TXT with other chapters). The words
 * alone are often not enough: short ones, such as the end of a line of dialogue, stand in many
 * places. So the text around the passage is remembered too, in plain values, because the old text
 * is gone by the time it is needed.
 */
import type { BookSource } from '../../engine/book/BookSource';
import {
  BookSearcher,
  isSearchable,
  surroundingsOf,
  type SearchHit,
  type SearchMatch,
  type Surroundings,
  type TextPoint,
} from '../../engine/search';

/** Where a passage stood in the text it was last seen in, and what stood around it. */
export interface Remembered {
  at: TextPoint;
  /** Length of its section: the same section again has the same. */
  sectionChars: number;
  around: Surroundings;
}

/** Null when the section cannot be read. */
export async function remember(source: BookSource, at: TextPoint): Promise<Remembered | null> {
  try {
    return await look(new BookSearcher(source), at);
  } catch {
    return null;
  }
}

async function look(searcher: BookSearcher, at: TextPoint): Promise<Remembered> {
  const index = await searcher.section(at.sectionIndex);
  return { at, sectionChars: index.raw.length, around: surroundingsOf(index, at.charOffset) };
}

export type Found =
  | { hit: SearchHit; remembered: Remembered }
  /** 'lost': the words are not in the text. 'unsure': they are, in places that cannot be told apart. */
  | 'lost'
  | 'unsure';

export async function relocate(
  source: BookSource,
  words: string,
  old: Remembered | null,
  signal: AbortSignal,
): Promise<Found> {
  const searcher = new BookSearcher(source);
  const found = async (match: SearchMatch): Promise<Found> => {
    const [hit] = await searcher.describe([match], signal);
    return hit ? { hit, remembered: await look(searcher, match) } : 'unsure';
  };
  // Most often its own chapter is as it was.
  if (old && old.at.sectionIndex < source.sections.length) {
    const now = await look(searcher, old.at);
    if (now.sectionChars === old.sectionChars && same(now.around, old.around))
      return found({ ...old.at, length: 1 });
  }
  if (!isSearchable(words)) return 'unsure';

  let best: SearchMatch | null = null;
  let most = -1;
  let tie = false;
  for await (const { sectionIndex, matches } of searcher.search(words, { signal })) {
    if (!matches.length) continue;
    const index = await searcher.section(sectionIndex);
    for (const match of matches) {
      const likeness = old ? alike(surroundingsOf(index, match.charOffset), old.around) : 0;
      if (likeness === most) tie = true;
      if (likeness <= most) continue;
      [best, most, tie] = [match, likeness, false];
    }
  }
  if (!best) return 'lost';
  return tie ? 'unsure' : found(best);
}

const same = (a: Surroundings, b: Surroundings) => a.before === b.before && a.after === b.after;

/** How many characters agree, outwards from the place. A heading put in between ends one side only. */
function alike(a: Surroundings, b: Surroundings): number {
  let before = 0;
  while (before < a.before.length && a.before.at(-1 - before) === b.before.at(-1 - before))
    before++;
  let after = 0;
  while (after < a.after.length && a.after[after] === b.after[after]) after++;
  return before + after;
}
