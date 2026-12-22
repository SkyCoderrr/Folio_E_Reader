/**
 * The number printed in a heading: 第一百二十八章, 第128回, 卷二, "CHAPTER XII.", "Letter 4", "12、".
 * All functions take folded text (engine/search/fold): lower case, full-width digits made plain.
 */

/** What is counted. A bare number ("12. The Storm") can be any of them, and mostly is a chapter. */
export type Level = 'chapter' | 'volume' | 'section' | null;

export interface PrintedNumber {
  value: number;
  level: Level;
  /** The very word, so that 第三回 asks for 回 before 章. */
  unit: string;
}

const DIGIT: Record<string, number> = {
  〇: 0, 零: 0, '○': 0,
  一: 1, 壹: 1, 二: 2, 贰: 2, 貳: 2, 两: 2, 兩: 2, 三: 3, 叁: 3, 參: 3, 四: 4, 肆: 4,
  五: 5, 伍: 5, 六: 6, 陆: 6, 陸: 6, 七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9,
};
const UNIT: Record<string, number> = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000 };
const HAN = `[${Object.keys(DIGIT).join('')}${Object.keys(UNIT).join('')}廿卅万萬]+`;
const WHOLE_HAN = new RegExp(`^${HAN}$`);

/** 十二, 一百零八, 一千二百, 廿三, 一二八 (digit by digit); null when it is not a number. */
export function chineseNumber(text: string): number | null {
  if (!WHOLE_HAN.test(text)) return null;
  const s = text.replace(/廿/g, '二十').replace(/卅/g, '三十');
  if ([...s].every((c) => c in DIGIT)) return Number([...s].map((c) => DIGIT[c]).join(''));
  let total = 0;
  let part = 0; // below 万
  let digit: number | null = null;
  let last = 1;
  for (const c of s) {
    if (c in DIGIT) {
      if (digit) return null; // 三五十
      digit = DIGIT[c]!;
      if (!digit) last = 1; // 一百零八: what follows are ones
    } else if (c in UNIT) {
      part += (digit || 1) * UNIT[c]!;
      last = UNIT[c]!;
      digit = null;
    } else {
      total = (part + (digit ?? 0) || 1) * 10_000;
      part = 0;
      last = 10_000;
      digit = null;
    }
  }
  // 一百二 is a hundred and twenty.
  return total + part + (digit ?? 0) * Math.max(1, last >= 100 ? last / 10 : 1);
}

const ROMAN = /^(?=.)m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/;
const ROMAN_VALUE: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
function romanNumber(s: string): number | null {
  if (!ROMAN.test(s)) return null;
  const v = [...s].map((c) => ROMAN_VALUE[c]!);
  return v.reduce((sum, n, i) => sum + (n < (v[i + 1] ?? 0) ? -n : n), 0);
}

const ONES = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const WORDS = new Map<string, number>(ONES.map((w, i) => [w, i + 1]));
TENS.forEach((w, i) => {
  const tens = (i + 2) * 10;
  WORDS.set(w, tens);
  ONES.slice(0, 9).forEach((one, k) => WORDS.set(`${w}-${one}`, tens + k + 1).set(`${w} ${one}`, tens + k + 1));
});
const WORD = `(?:${TENS.join('|')})(?:[- ](?:${ONES.slice(0, 9).join('|')})\\b)?|${[...ONES].reverse().join('|')}`;

const numberOf = (s: string): number | null =>
  /^\d+$/.test(s) ? Number(s) : (WORDS.get(s) ?? romanNumber(s) ?? chineseNumber(s));

const HAN_UNITS: [Level, string][] = [
  ['chapter', '章回话話幕折篇讲講课課'],
  ['volume', '卷部集册冊季编編'],
  ['section', '节節'],
];
const HAN_LEVEL = new Map(HAN_UNITS.flatMap(([level, chars]) => [...chars].map((c) => [c, level] as const)));
const HAN_UNIT = `[${[...HAN_LEVEL.keys()].join('')}]`;

const LATIN: Record<string, [Level, string]> = {
  chapter: ['chapter', 'chapter'], chap: ['chapter', 'chapter'], ch: ['chapter', 'chapter'],
  letter: ['chapter', 'letter'], canto: ['chapter', 'canto'], scene: ['chapter', 'scene'],
  stave: ['chapter', 'stave'], lesson: ['chapter', 'lesson'], episode: ['chapter', 'episode'],
  book: ['volume', 'book'], part: ['volume', 'part'], volume: ['volume', 'volume'],
  vol: ['volume', 'volume'], act: ['volume', 'act'],
  section: ['section', 'section'], sec: ['section', 'section'],
};
const LATIN_UNIT = Object.keys(LATIN).join('|');

const HAN_FORM = `第\\s*(?<n1>\\d+|${HAN})\\s*(?<u1>${HAN_UNIT})`;
const SCROLL_FORM = `(?<u2>卷)\\s*第?\\s*(?<n2>\\d+|${HAN})(?!\\d|${HAN}|${HAN_UNIT})`; // 卷二, not 上卷 第二回
const LATIN_FORM = `\\b(?<u3>${LATIN_UNIT})(?:\\b|(?=\\d)|(?<=chapter)(?=[ivxlcdm]+\\b))\\.?\\s*(?<n3>\\d+|(?:${WORD})\\b|[ivxlcdm]+\\b)`;
const PRINTED = new RegExp(`${HAN_FORM}|${SCROLL_FORM}|${LATIN_FORM}`, 'g');
/** "12. The Storm", "XII", "十二、": a number that opens the heading. */
const LEADING = new RegExp(`^(\\d+|[ivxlcdm]+|${HAN})(?=$|[、:)\\]\\s·-]|\\.(?!\\d))`);

function printed(groups: Record<string, string | undefined>): PrintedNumber | null {
  const number = numberOf((groups.n1 ?? groups.n2 ?? groups.n3)!);
  if (number === null) return null;
  const [level, unit] = groups.u3 ? LATIN[groups.u3]! : [HAN_LEVEL.get((groups.u1 ?? groups.u2)!)!, (groups.u1 ?? groups.u2)!];
  return { value: number, level, unit };
}

/** A number and where it stands in the heading, with the word for what it counts. */
export type NumberInHeading = PrintedNumber & { from: number; to: number };

/** Every number printed in a heading ("第二卷 第十二章" has two). */
export function printedNumbers(heading: string): NumberInHeading[] {
  const out: NumberInHeading[] = [];
  for (const m of heading.matchAll(PRINTED)) {
    const n = printed(m.groups!);
    if (n) out.push({ ...n, from: m.index, to: m.index + m[0].length });
  }
  if (out.length) return out;
  const leading = LEADING.exec(heading)?.[1] ?? '';
  const value = numberOf(leading);
  return value === null ? out : [{ value, level: null, unit: '', from: 0, to: leading.length }];
}

const ASKED = new RegExp(
  `^(?:第\\s*(?<n1>\\d+|${HAN})\\s*(?<u1>${HAN_UNIT})?|(?<n4>\\d+|${HAN})\\s*(?<u4>${HAN_UNIT})|${SCROLL_FORM}|${LATIN_FORM})\\.?\\s*(?<rest>.*)$`,
);

/** What was typed, when it asks for a number: "第128章", "128章", "第12", "chapter 12 storm", "XII". */
export function askedNumber(query: string): (PrintedNumber & { rest: string }) | null {
  const g = ASKED.exec(query)?.groups;
  if (g) {
    const unit = g.u1 ?? g.u4;
    const value = numberOf((g.n1 ?? g.n4 ?? g.n2 ?? g.n3)!);
    if (value === null) return null;
    if (g.n2 || g.n3) return { ...printed(g)!, rest: g.rest! };
    return { value, level: unit ? HAN_LEVEL.get(unit)! : null, unit: unit ?? '', rest: g.rest! };
  }
  const value = numberOf(query);
  return value === null ? null : { value, level: null, unit: '', rest: '' };
}

/** 0: the very number asked for, 1: the same number of another kind of chapter, null: another one. */
export function answers(asked: PrintedNumber, heading: PrintedNumber): 0 | 1 | null {
  if (asked.value !== heading.value) return null;
  if (asked.unit === heading.unit) return 0;
  const level = (n: PrintedNumber) => n.level ?? 'chapter';
  return level(asked) === level(heading) ? 1 : null;
}
