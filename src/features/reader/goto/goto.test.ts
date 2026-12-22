import { describe, expect, it } from 'vitest';
import type { TocItem } from '../../../engine/book/BookSource';
import { buildTocSpans } from '../../toc/tocModel';
import type { BookmarkRowData } from '../../toc/TocSidebar';
import { askedNumber, chineseNumber, printedNumbers } from './chapterNumber';
import { contentsIndex } from './contentsIndex';
import { answer, exactPercent, showFrom, type GoToBook } from './destinations';

const flat = (...labels: string[]): TocItem[] => labels.map((label, i) => ({ label, href: `s${i}` }));
const titles = (toc: TocItem[], query: string) => {
  const index = contentsIndex(toc);
  return index.find(query).map((h) => index.entries[h.entry]!.label);
};
/** Every entry is a section of its own; hrefs beginning with "x" lead nowhere. */
function bookOf(toc: TocItem[], extra: Partial<GoToBook> = {}): GoToBook {
  const index = contentsIndex(toc);
  const spans = buildTocSpans(toc, {
    resolve: (href) => (href.startsWith('x') ? null : Number(href.slice(1))),
    weights: index.entries.map(() => 100),
    chapterKey: (s) => `s:${s}`,
  });
  return {
    index,
    spans,
    current: null,
    bookmarks: [],
    entryAt: (p) => spans.filter((s) => s.start !== null && s.from <= p).at(-1)?.key ?? null,
    ...extra,
  };
}
const ask = (book: GoToBook, text: string) => answer(book, text, 0.4, false);

describe('printed chapter numbers', () => {
  it('reads Chinese numbers as they are written in headings', () => {
    const read = { 十二: 12, 二十: 20, 一百零八: 108, 一百二十八: 128, 一百二: 120, 一千二百: 1200, 廿三: 23, 一二八: 128, 一〇八: 108, 两百五十: 250, 一万两千: 12_000, 壹佰: 100 };
    for (const [text, value] of Object.entries(read)) expect(chineseNumber(text), text).toBe(value);
    for (const text of ['', '三五十', '山水', 'mild']) expect(chineseNumber(text), text).toBeNull();
  });

  it('finds the number anywhere in a heading, with what it counts', () => {
    const one = (s: string) => printedNumbers(s).map((n) => `${n.level}:${n.value}`);
    expect(one('i hope mr. bingley will like it. chapter xii.')).toEqual(['chapter:12']);
    expect(one('第二卷 第十二章 风起')).toEqual(['volume:2', 'chapter:12']);
    expect(one('卷第十二回')).toEqual(['chapter:12']);
    expect(one('卷三 山水')).toEqual(['volume:3']);
    expect(one('chapter twenty-one')).toEqual(['chapter:21']);
    expect(one('ch.7')).toEqual(['chapter:7']);
    expect(one('“on the stairs.” chapterxxvii.')).toEqual(['chapter:27']);
    expect(one('chi lu')).toEqual([]);
    expect(one('ch12')).toEqual(['chapter:12']);
    expect(one('12. the storm')).toEqual(['null:12']);
    expect(one('十二、风起')).toEqual(['null:12']);
    expect(one('part of the mild chapter')).toEqual([]);
    expect(one('3.2 results')).toEqual([]);
  });

  it('knows a question for a number from other words', () => {
    expect(askedNumber('第128章')).toMatchObject({ value: 128, level: 'chapter', unit: '章', rest: '' });
    expect(askedNumber('十二回')).toMatchObject({ value: 12, unit: '回' });
    expect(askedNumber('第12')).toMatchObject({ value: 12, level: null });
    expect(askedNumber('chapter 12 storm')).toMatchObject({ value: 12, rest: 'storm' });
    expect(askedNumber('xii')).toMatchObject({ value: 12 });
    for (const text of ['三国演义', 'darcy', 'chapter', '第', 'part of me']) expect(askedNumber(text), text).toBeNull();
  });
});

describe('chapter titles', () => {
  it('folds case, accents, width and quotes, and marks the match in the title as printed', () => {
    const toc = flat('Preface', 'The Café’s “End”', 'ＡＢＣ');
    const index = contentsIndex(toc);
    const [hit] = index.find("cafe's");
    expect(hit!.marks.map(([a, b]) => index.entries[hit!.entry]!.label.slice(a, b))).toEqual(['Café’s']);
    expect(titles(toc, 'abc')).toEqual(['ＡＢＣ']);
    expect(titles(toc, '"end"')).toEqual(['The Café’s “End”']);
    expect(titles(toc, 'nothing')).toEqual([]);
  });

  it('puts titles that begin with the words first, then words, then parts of words', () => {
    expect(titles(flat('Unending', 'At the end', 'End of the road', 'Bend'), 'end')).toEqual([
      'End of the road', 'At the end', 'Unending', 'Bend',
    ]);
  });

  it('finds all the words in any order, and Chinese without the spaces and marks between', () => {
    expect(titles(flat('Mr. Darcy writes a letter', 'A letter'), 'letter darcy')).toEqual(['Mr. Darcy writes a letter']);
    expect(titles(flat('第一回：灵根 育孕', '第二回 悟彻'), '第一回灵根育孕')).toEqual(['第一回：灵根 育孕']);
    expect(titles(flat('so on', 'reason'), 'eas on')).toEqual(['reason']);
  });

  it('gives the chapter whose heading prints the number, however it is written', () => {
    const toc = flat('序', '第十二章 风起', '第一百二十八章 归来', '第128节', '第1280章', '第12章 重写');
    expect(titles(toc, '第128章')).toEqual(['第一百二十八章 归来']);
    expect(titles(toc, '第12章')).toEqual(['第十二章 风起', '第12章 重写']);
    expect(titles(toc, '第１２章')).toEqual(['第十二章 风起', '第12章 重写']);
    expect(titles(toc, '第12章 风')[0]).toBe('第十二章 风起');
    expect(titles(toc, '128')).toEqual(['第一百二十八章 归来', '第128节', '第1280章']);
    expect(titles(flat('Chapter 1', 'Chapter 10', 'Chapter 12', 'CHAPTER XII'), 'chapter 1')).toEqual(['Chapter 1', 'Chapter 10', 'Chapter 12']);
    const [hit] = contentsIndex(flat('CHAPTER X.', 'It rains. CHAPTER XII.')).find('chapter 12');
    expect(hit).toEqual({ entry: 1, marks: [[10, 21]] }); // marked, so that it is shown in a long title
  });

  it('asks for the kind of number that was typed first', () => {
    const toc = flat('第三卷 归途', '第三回 猴王', '第三章 出海');
    expect(titles(toc, '第三章')).toEqual(['第三章 出海', '第三回 猴王']);
    expect(titles(toc, '第3卷')).toEqual(['第三卷 归途']);
  });

  it('knows nested entries and what they belong to, and survives empty titles', () => {
    const toc: TocItem[] = [
      { label: 'Part One', href: 's0', subitems: [{ label: 'Chapter 1', href: 's1' }, { label: ' ', href: 's2' }] },
      { label: 'Part Two', href: 's3', subitems: [{ label: 'Chapter 1', href: 's4', subitems: null }] },
    ];
    const index = contentsIndex(toc);
    expect(index.find('chapter 1').map((h) => index.entries[h.entry]!.parent)).toEqual(['Part One', 'Part Two']);
    expect(index.entries.map((e) => e.key)).toEqual(['0', '0.0', '0.1', '1', '1.0']);
    expect(index.entries[2]!.label).toBe('Untitled');
    expect(contentsIndex(toc)).toBe(index);
  });

  it('answers in an instant in a book of 10,000 chapters', () => {
    const toc = Array.from({ length: 10_000 }, (_, i) => ({ label: `第${i + 1}章 花果山下的故事 ${i % 97}`, href: `s${i}` }));
    const book = bookOf(toc);
    ask(book, '第1章'); // the first question builds the index
    const queries = ['第9999章', '花果山', '故事 96', '第一百二十八章', '#7380', '73.8', '山下的故事96', '没有这个'];
    const start = performance.now();
    for (const q of queries) ask(book, q);
    expect((performance.now() - start) / queries.length).toBeLessThan(60); // some 10 ms, on a busy machine
    expect(ask(book, '第一百二十八章').rows[0]).toMatchObject({ entry: 127 });
  });
});

describe('answers', () => {
  const book = bookOf([...flat('Preface', 'I', 'II', 'III'), { label: 'Notes', href: 'x' }, { label: 'IV', href: 's5' }]);
  const kinds = (a: ReturnType<typeof ask>) => a.rows.map((r) => (r.kind === 'entry' ? book.index.entries[r.entry]!.label : r.kind));

  it('shows a percentage at its place between the chapters', () => {
    const a = ask(book, '40');
    expect(kinds(a)).toEqual(['Preface', 'I', 'II', 'place', 'III', 'Notes', 'IV']);
    expect(a.rows[a.active]).toEqual({ kind: 'place', progress: 0.4, here: false });
    expect(answer({ ...book, current: '1' }, '40%', 0.4, true)).toMatchObject({ active: 2, rows: { 2: { here: true } } });
    expect(answer({ ...book, current: '1' }, '', 0.4, false)).toMatchObject({ active: 2, rows: { 2: { here: true } } });
    // Which chapter that is, is not known yet: only the place itself.
    expect(ask({ ...book, entryAt: () => undefined }, '40').rows).toHaveLength(1);
  });

  it('counts contents entries as the readout does: those that lead somewhere', () => {
    expect(ask(book, '#5')).toMatchObject({ active: 5, invalid: false });
    expect(ask(book, '＃２')).toMatchObject({ active: 1 });
    expect(ask(book, '#6')).toMatchObject({ rows: [], active: -1, invalid: true, note: 'This book has 5 contents entries.' });
    expect(ask(book, '#0').invalid).toBe(true);
    expect(ask({ ...book, current: '3' }, '#')).toMatchObject({ active: 3, invalid: false });
    expect(kinds(ask(book, '#preface'))).toEqual(['Preface']);
  });

  it('goes to the entry number only when no heading prints it', () => {
    expect(kinds(ask(book, 'chapter 2'))).toEqual(['II']);
    const untitled = bookOf(flat('Dawn', 'Noon', 'Dusk'));
    expect(ask(untitled, 'Chapter 2')).toMatchObject({ rows: [{ kind: 'entry', entry: 1 }, { kind: 'search' }], note: 'No heading has that number.' });
  });

  it('offers the text of the book when no title answers', () => {
    expect(ask(book, ' 花果山 ')).toMatchObject({ rows: [{ kind: 'search', text: '花果山' }], active: 0, note: 'No chapter contains “花果山”.' });
    expect(ask(book, '130').note).toBe('No chapter contains “130”. A percentage ends at 100.');
    expect(ask(bookOf([]), 'word').note).toBe('This book has no contents.');
    expect(ask(bookOf([]), '#3')).toMatchObject({ rows: [], invalid: true });
    expect(ask(bookOf([]), '50').rows).toHaveLength(1);
  });

  it('says that a percentage outside the book is none', () => {
    for (const text of ['130%', '１２８％', '-5%']) expect(ask(book, text), text).toMatchObject({ rows: [], invalid: true, note: 'Enter a number from 0 to 100.' });
  });

  it('finds bookmarks by their words or their chapter', () => {
    const row = (id: string, label: string, excerpt: string): BookmarkRowData => ({ id, label, excerpt, progress: 0.2, createdAt: '' });
    const marked = { ...book, bookmarks: [row('a', 'II', 'In the Gardén of the king'), row('b', 'Garden', '')] };
    expect(ask(marked, '@').rows).toHaveLength(2);
    expect(ask(marked, '＠garden').rows).toMatchObject([{ row: { id: 'a' }, marks: [[7, 13]] }, { row: { id: 'b' }, labelMarks: [[0, 6]] }]);
    expect(ask(marked, '@ sea')).toMatchObject({ rows: [], note: 'No bookmark contains “sea”.' });
    expect(ask(book, '@').note).toBe('No bookmarks yet');
  });
});

it('writes a percentage as exactly as it was asked for', () => {
  expect([0, 0.37, 0.375, 0.29, 1].map(exactPercent)).toEqual(['0%', '37%', '37.5%', '29%', '100%']);
});

it('begins a long title near its first match, at a word', () => {
  const long = 'Mrs Bennet and her two youngest girls. CHAPTER IX.';
  expect(long.slice(showFrom(long, [[39, 46]]))).toBe('girls. CHAPTER IX.');
  expect(showFrom(long, [[4, 10]])).toBe(0);
  const han = '第十二章风起于青萍之末而止于草莽之间的漫长故事';
  expect(han.slice(showFrom(han, [[20, 22]]))).toBe('莽之间的漫长故事');
});
