/**
 * Text folding for in-book search, with a map back to the original UTF-16 offsets.
 *
 * "Cafe" finds "café", "it's" finds "it’s", "ABC" finds "ＡＢＣ", "fi" finds "ﬁ", "漢字" is itself.
 * Folding works on clusters (a character plus what combines with it), so a match always covers
 * whole characters of the book and Locator offsets stay exact.
 */

export interface Folded {
  text: string;
  /** starts[i], ends[i]: the raw UTF-16 range the folded unit i came from. */
  starts: Uint32Array;
  ends: Uint32Array;
}

/** Separator between blocks (paragraphs, cells): never typed, so no match runs across it. */
export const BLOCK_BREAK = '\u0001';

/** Letters Unicode does not decompose, and typographic marks a keyboard does not have. */
const SPECIAL: Record<string, string> = {
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  æ: 'ae',
  œ: 'oe',
  ħ: 'h',
  ŧ: 't',
  '‘': "'",
  '’': "'",
  '‚': "'",
  '‛': "'",
  ʼ: "'",
  '′': "'",
  '´': "'",
  '`': "'",
  '“': '"',
  '”': '"',
  '„': '"',
  '‟': '"',
  '″': '"',
  '«': '"',
  '»': '"',
  '‐': '-',
  '‑': '-',
  '‒': '-',
  '–': '-',
  '—': '-',
  '―': '-',
  '−': '-',
};

/** Invisible formatting: soft hyphens, zero-width spaces and joiners, directional marks, BOM. */
const INVISIBLE = /[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/;
/**
 * Accents of Latin, Greek, Cyrillic, Arabic and Hebrew. Not the vowel signs of Indic scripts, and
 * not the kana voicing marks: those make different letters.
 */
const ACCENTS = /(?![\u3099\u309a])(?=[\p{Script=Inherited}\p{Script=Hebrew}])\p{M}/gu;
/** White space, one letter built of conjoining jamo, or a character with its combining marks. */
const CLUSTER = /\s+|[\u1100-\u115f][\u1160-\u11a7]+[\u11a8-\u11ff]*|[\s\S][\p{M}\uff9e\uff9f]*/gu;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]/u;

/** Drops the source line breaks between two CJK characters: they are not shown (see add()). */
export const hiddenBreaks = (raw: string): string =>
  raw.replace(/\s*\n\s*/g, (space, at: number) =>
    WIDE.test(raw[at - 1] ?? '') && WIDE.test(raw[at + space.length] ?? '') ? '' : space,
  );

const cache = new Map<string, string>();

function foldCluster(raw: string): string {
  let out = cache.get(raw);
  if (out === undefined) {
    out = SPECIAL[raw] ?? '';
    // Upper then lower case also folds "ß" to "ss" and both sigmas to one.
    const plain = raw.normalize('NFKD').toUpperCase().toLowerCase().normalize('NFKD');
    if (!out)
      for (const ch of plain.replace(ACCENTS, ''))
        if (!INVISIBLE.test(ch)) out += SPECIAL[ch] ?? ch;
    out = out.normalize('NFC').replace(/\s+/g, ' ');
    if (cache.size > 20_000) cache.clear();
    cache.set(raw, out);
  }
  return out;
}

/** Characters that fold to themselves (or to lower case) without a table: the fast path. */
const isPlain = (c: number): boolean =>
  (c > 0x20 && c < 0x7f && c !== 0x60) || (c >= 0x4e00 && c <= 0x9fff);
/** Whether the character at `i` stands alone (nothing after it combines with it). */
const standsAlone = (raw: string, i: number): boolean => {
  const next = raw.charCodeAt(i + 1);
  return Number.isNaN(next) || next < 0x300 || (next >= 0x4e00 && next <= 0x9fff);
};

/** Growable output: folding usually keeps the length, ligatures and full forms add a little. */
export class FoldBuilder {
  #parts: string[] = [];
  #starts: Uint32Array;
  #ends: Uint32Array;
  #n = 0;
  #last = '';

  constructor(capacity: number) {
    this.#starts = new Uint32Array(capacity + 16);
    this.#ends = new Uint32Array(capacity + 16);
  }

  #push(text: string, start: number, end: number): void {
    if (this.#n + text.length > this.#starts.length) {
      const grow = (a: Uint32Array) => {
        const b = new Uint32Array(a.length * 2 + text.length);
        b.set(a);
        return b;
      };
      this.#starts = grow(this.#starts);
      this.#ends = grow(this.#ends);
    }
    this.#parts.push(text);
    for (let i = 0; i < text.length; i++) {
      this.#starts[this.#n] = start;
      this.#ends[this.#n++] = end;
    }
    this.#last = text[text.length - 1] ?? this.#last;
  }

  /** A block boundary or a line break at raw offset `at`; repeated ones collapse. */
  gap(kind: 'block' | 'line', at: number): void {
    if (this.#last === BLOCK_BREAK || this.#n === 0) return;
    if (kind === 'block') this.#push(BLOCK_BREAK, at, at);
    else if (this.#last !== ' ') this.#push(' ', at, at);
  }

  /** Folds `raw`, whose first character is at offset `base` of the section. */
  add(raw: string, base: number): void {
    let i = 0;
    while (i < raw.length) {
      const c = raw.charCodeAt(i);
      if (isPlain(c) && standsAlone(raw, i)) {
        const ch = raw[i]!;
        this.#push(c < 0x7f ? ch.toLowerCase() : ch, base + i, base + i + 1);
        i++;
        continue;
      }
      CLUSTER.lastIndex = i;
      const cluster = CLUSTER.exec(raw)![0];
      const end = i + cluster.length;
      const folded = foldCluster(cluster);
      if (folded === ' ') {
        // A source line break between two CJK characters is not shown, so it is not a space.
        const hidden =
          cluster.includes('\n') && WIDE.test(raw[i - 1] ?? '') && WIDE.test(raw[end] ?? '');
        if (!hidden && this.#last !== ' ' && this.#last !== BLOCK_BREAK && this.#n > 0)
          this.#push(' ', base + i, base + end);
      } else if (folded) this.#push(folded, base + i, base + end);
      i = end;
    }
  }

  done(): Folded {
    return {
      text: this.#parts.join(''),
      starts: this.#starts.slice(0, this.#n),
      ends: this.#ends.slice(0, this.#n),
    };
  }
}

export function foldText(raw: string): Folded {
  const b = new FoldBuilder(raw.length);
  b.add(raw, 0);
  return b.done();
}

/** The query as it is looked up: folded, trimmed, inner white space collapsed. */
export const foldQuery = (query: string): string => foldText(query.trim()).text.trim();

/** One CJK character is a word; one Latin letter matches half the book. */
export function isSearchable(query: string): boolean {
  const q = foldQuery(query);
  return (
    Array.from(q).length > 1 ||
    WIDE.test(q) ||
    /[^\p{ASCII}\p{L}]/u.test(q) ||
    /\p{Script=Hangul}/u.test(q)
  );
}

/** Display width in half-width columns, so excerpts are as long in Chinese as in English. */
export const charWidth = (ch: string): number =>
  WIDE.test(ch) || /\p{Script=Hangul}/u.test(ch) ? 2 : 1;
