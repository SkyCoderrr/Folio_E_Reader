/**
 * Finds a kept passage again after its text was divided anew (a TXT with other chapters). The words
 * alone are often not enough: short ones, such as the end of a line of dialogue, stand in many
 * places. So the text around the passage is remembered too, in plain values, because the old text
 * is gone by the time it is needed. A chapter that is in the file twice has the same text around the
 * passage too: only the place in the file tells the copies apart (engine/book/txtPlaces.ts).
 */
import {
  compare,
  isLikely,
  isRelined,
  squash,
  thePlace,
  type Candidate,
} from '../../engine/annotations/anchor';
import type { BookSource } from '../../engine/book/BookSource';
import {
  canBe,
  divisionOf,
  inTxt,
  type PageSize,
  type TxtPlace,
} from '../../engine/book/txtPlaces';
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
  /** Its place in the file, and how long that is: decoded in another way, it is another one. */
  inFile: TxtPlace;
  fileChars: number;
  around: Surroundings;
}

/** Null when the section cannot be read. */
export async function remember(source: BookSource, at: TextPoint): Promise<Remembered | null> {
  try {
    return await look(new BookSearcher(source), divisionOf(source), at);
  } catch {
    return null;
  }
}

async function look(
  searcher: BookSearcher,
  division: readonly number[],
  at: TextPoint,
): Promise<Remembered> {
  const index = await searcher.section(at.sectionIndex);
  return {
    at,
    inFile: inTxt(division, at.sectionIndex, at.charOffset),
    fileChars: division.at(-1)!,
    around: surroundingsOf(index, at.charOffset),
  };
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
  const division = divisionOf(source);
  const found = async (match: SearchMatch): Promise<Found> => {
    const [hit] = await searcher.describe([match], signal);
    return hit ? { hit, remembered: await look(searcher, division, match) } : 'unsure';
  };
  const inFile = old && old.fileChars === division.at(-1) ? old.inFile : null;
  // Most often its own chapter is as it was.
  if (old && inFile && old.at.sectionIndex < source.sections.length) {
    const now = await look(searcher, division, old.at);
    if (now.inFile.from === inFile.from && same(now.around, old.around))
      return found({ ...old.at, length: 1 });
  }
  if (!isSearchable(words)) return 'unsure';

  const matches: SearchMatch[] = [];
  const pages: PageSize[] = [];
  for await (const batch of searcher.search(words, { signal })) {
    for (const match of batch.matches) matches.push(match);
    const raw = inFile && !batch.failed ? (await searcher.section(batch.sectionIndex)).raw : '';
    pages.push({ chars: raw.length, inked: squash(raw).length });
  }
  if (!matches.length) return 'lost';

  const canBeAt = (match: SearchMatch, relined: boolean) =>
    !inFile ||
    canBe(inFile, inTxt(division, match.sectionIndex, match.charOffset), division, pages, relined);
  const places: Candidate<SearchMatch>[] = [];
  for (const match of matches) {
    if (!canBeAt(match, true)) continue;
    const index = await searcher.section(match.sectionIndex);
    places.push({ at: match, ...weigh(surroundingsOf(index, match.charOffset), old?.around) });
  }
  // Where nothing around them is as it was, short words can still be the only ones.
  const likely = places.filter(isLikely);
  const place = thePlace(likely.length ? likely : places, canBeAt);
  return place ? found(place) : 'unsure';
}

const same = (a: Surroundings, b: Surroundings) => a.before === b.before && a.after === b.after;

function weigh(now: Surroundings, old: Surroundings | undefined): Omit<Candidate, 'at'> {
  if (!old) return { sure: true, agreed: 0, relined: false };
  const from = -Math.min(now.before.length, old.before.length);
  const to = Math.min(now.after.length, old.after.length);
  return { ...compare(now, old), relined: isRelined(now.breaks, old.breaks, from, to) };
}
