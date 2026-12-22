/**
 * The titles in the contents of a book, all of them at every depth, ready to be searched on each
 * key: they are folded once into one string, so a look-up in 10,000 chapters is one pass over it.
 */
import type { TocItem } from '../../../engine/book/BookSource';
import { BLOCK_BREAK, FoldBuilder, foldQuery, hiddenBreaks, type Folded } from '../../../engine/search/fold';
import { answers, askedNumber, printedNumbers, type NumberInHeading } from './chapterNumber';

export interface ContentsEntry {
  /** Row key of tocModel: spans and entries are both in document order, one for each item. */
  key: string;
  label: string;
  href: string;
  /** The entry it belongs to: tells one "Chapter 1" from another. */
  parent: string | null;
}

/** UTF-16 range of a label. */
export type Span = readonly [start: number, end: number];

export interface TitleHit {
  /** Index into ContentsIndex.entries. */
  entry: number;
  marks: readonly Span[];
}

export interface ContentsIndex {
  entries: readonly ContentsEntry[];
  /** Entries whose title answers `query`, the best first, then in the order of the book. */
  find(query: string): TitleHit[];
}

const oneLine = (label: string): string => hiddenBreaks(label).replace(/\s+/g, ' ').trim();
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD = /[\p{L}\p{N}]/u;

/** How well a title answers. The number printed in it goes before everything else. */
const Tier = { Number: 0, SameNumber: 1, Start: 2, Word: 3, Inside: 4, AllWords: 5, NoSpaces: 6 } as const;
type Tier = (typeof Tier)[keyof typeof Tier];

function build(toc: readonly TocItem[]): ContentsIndex {
  const entries: ContentsEntry[] = [];
  const walk = (items: readonly TocItem[], prefix: string, parent: string | null) =>
    items.forEach((item, i) => {
      const key = `${prefix}${i}`;
      const label = oneLine(item.label ?? '');
      entries.push({ key, label: label || 'Untitled', href: item.href, parent });
      if (item.subitems?.length) walk(item.subitems, `${key}.`, label || null);
    });
  walk(toc, '', null);

  // Titles stand one after another with a break between them, which no query contains.
  const rawAt: number[] = [];
  let raw = 0;
  for (const e of entries) {
    rawAt.push(raw);
    raw += e.label.length + 1;
  }
  const builder = new FoldBuilder(raw);
  entries.forEach((e, i) => {
    builder.add(e.label, rawAt[i]!);
    builder.gap('block', rawAt[i]! + e.label.length);
  });
  const all: Folded = builder.done();
  /** Where each title starts in the folded text; an empty one has the place of the next. */
  const at: number[] = [];
  for (let i = 0, k = 0; i < entries.length; i++) {
    while (k < all.starts.length && all.starts[k]! < rawAt[i]!) k++;
    at.push(k);
  }
  const entryAt = (offset: number): number => {
    let lo = 0;
    let hi = at.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (at[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const titleOf = (i: number): string => {
    const end = all.text.indexOf(BLOCK_BREAK, at[i]);
    return all.text.slice(at[i], end < 0 ? undefined : end);
  };
  const mark = (entry: number, from: number, to: number): Span => [
    all.starts[from]! - rawAt[entry]!,
    all.ends[to - 1]! - rawAt[entry]!,
  ];

  let numbers: NumberInHeading[][] | undefined;
  let tight: { text: string; from: number[] } | undefined;
  /** The same titles without spaces and punctuation: 第一回灵根 finds 第一回：灵根. */
  const squeeze = () => {
    if (tight) return tight;
    const from: number[] = [];
    let text = '';
    for (let i = 0; i < all.text.length; i++) {
      const c = all.text[i]!;
      if (c !== BLOCK_BREAK && !WORD.test(c)) continue;
      text += c;
      from.push(i);
    }
    return (tight = { text, from });
  };

  const occurrences = (needle: string, visit: (entry: number, from: number, to: number) => void) => {
    for (let i = all.text.indexOf(needle); i >= 0; i = all.text.indexOf(needle, i + needle.length))
      visit(entryAt(i), i, i + needle.length);
  };

  const find = (query: string): TitleHit[] => {
    const q = foldQuery(query);
    if (!q) return [];
    const best = new Map<number, { tier: Tier; marks: Span[] }>();
    const offer = (entry: number, tier: Tier, marks: Span[]) => {
      const now = best.get(entry);
      if (!now || tier < now.tier) best.set(entry, { tier, marks });
    };

    occurrences(q, (entry, from, to) => {
      const before = all.text[from - 1] ?? BLOCK_BREAK;
      const tier =
        before === BLOCK_BREAK ? Tier.Start
        : !WORD.test(before) || CJK.test(all.text[from]!) ? Tier.Word
        : Tier.Inside;
      offer(entry, tier, [mark(entry, from, to)]);
    });

    const asked = askedNumber(q);
    if (asked) {
      numbers ??= entries.map((_, i) => printedNumbers(titleOf(i)));
      const printed = (i: number): { tier: Tier; mark: Span } | null => {
        for (const [kind, tier] of [[0, Tier.Number], [1, Tier.SameNumber]] as const) {
          const n = numbers![i]!.find((one) => answers(asked, one) === kind);
          if (n) return { tier, mark: mark(i, at[i]! + n.from, at[i]! + n.to) };
        }
        return null;
      };
      const { rest } = asked;
      if (rest)
        occurrences(rest, (i, from, to) => {
          const number = printed(i);
          if (number) offer(i, number.tier, [number.mark, mark(i, from, to)].sort((a, b) => a[0] - b[0]));
        });
      else
        entries.forEach((_, i) => {
          const number = printed(i);
          if (number) offer(i, number.tier, [number.mark]);
        });
    }

    const words = [...new Set(q.split(' '))];
    if (words.length > 1) {
      const found = words.map((word) => {
        const at = new Map<number, Span>();
        occurrences(word, (entry, from, to) => !at.has(entry) && at.set(entry, mark(entry, from, to)));
        return at;
      });
      for (const entry of found[0]!.keys())
        if (found.every((f) => f.has(entry)))
          offer(entry, Tier.AllWords, found.map((f) => f.get(entry)!).sort((a, b) => a[0] - b[0]));
    }

    if (CJK.test(q)) {
      const { text, from } = squeeze();
      const needle = [...q].filter((c) => WORD.test(c)).join('');
      if (needle)
        for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) {
          const entry = entryAt(from[i]!);
          offer(entry, Tier.NoSpaces, [mark(entry, from[i]!, from[i + needle.length - 1]! + 1)]);
        }
    }

    return [...best]
      .sort(([a, x], [b, y]) => x.tier - y.tier || a - b)
      .map(([entry, { marks }]) => ({ entry, marks }));
  };
  return { entries, find };
}

const built = new WeakMap<readonly TocItem[], ContentsIndex>();
/** Built once per book, when it is first asked for. */
export function contentsIndex(toc: readonly TocItem[]): ContentsIndex {
  let index = built.get(toc);
  if (!index) built.set(toc, (index = build(toc)));
  return index;
}
