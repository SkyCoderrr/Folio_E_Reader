// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { BookSource } from '../book/BookSource';
import { buildSectionText } from '../renderers/flow/sectionText';
import { contextOf, findPlaces, holds, readText, squash, thePlace, wanted, type Found } from './anchor';

const page = (html: string) => new DOMParser().parseFromString(`<html><body>${html}</body></html>`, 'text/html');
const book = (...sections: string[]): BookSource => ({
  format: 'txt',
  metadata: { title: '' },
  toc: [],
  sections: sections.map((html, i) => ({
    id: String(i), linear: true, size: html.length,
    load: async () => '', unload: () => undefined,
    createDocument: async () => {
      if (html === 'broken') throw new Error('broken');
      return page(html);
    },
  })),
  resolveHref: () => null,
  splitTOCHref: (href) => [href],
  destroy: () => undefined,
});
const raw = (html: string) => page(html).body.textContent!;
/** An annotation of `quote` in `html`, with the context the reader stores. */
function note(html: string, quote: string, nth = 0) {
  const text = raw(html);
  let at = text.indexOf(quote);
  for (; nth > 0; nth--) at = text.indexOf(quote, at + 1);
  const end = at + quote.length;
  return {
    anchor: { startChar: at, endChar: end },
    want: wanted({ quote, prefix: text.slice(Math.max(0, at - 64), at), suffix: text.slice(end, end + 64) }),
  };
}
const candidates = async (source: BookSource, ...wants: ReturnType<typeof wanted>[]) =>
  (await findPlaces(source, wants, new AbortController().signal)).found;
/** Where nothing is known of the place in the book it was at. */
const find = async (...args: Parameters<typeof candidates>) =>
  (await candidates(...args)).map((places) => thePlace(places, () => 0));
/** The text a found place covers. */
const at = (source: string[], place: { sectionIndex: number; startChar: number; endChar: number } | null) =>
  place && squash(raw(source[place.sectionIndex]!).slice(place.startChar, place.endChar));

const A = '<h2>第一回</h2><p>话说天下大势，分久必合，合久必分。</p><p>他笑了。</p><p>众人听了，一齐称是，便各自散去。</p>';
const B = '<h2>第二回</h2><p>且说次日清晨，玄德引兵出城。</p><p>他笑了。</p><p>关公在后，张飞在前，直取黄巾。</p>';

describe('a place in the text', () => {
  it('holds while the words and what is around them are there', () => {
    const { anchor, want } = note(A, '他笑了。');
    expect(holds(readText(page(A)), anchor, want)).toBe(true);
    expect(holds(readText(page(B)), anchor, want)).toBe(false);
  });
  it('does not hold for the same words in another place', () => {
    const { want } = note(A, '他笑了。');
    const there = note(B, '他笑了。').anchor;
    expect(raw(B).slice(there.startChar, there.endChar)).toBe('他笑了。');
    expect(holds(readText(page(B)), there, want)).toBe(false);
  });
  it('is measured without ruby readings, hidden text and the numbers of notes', () => {
    const html = '<p>前文<ruby>漢<rt>かん</rt></ruby>字<a href="#n1" role="doc-noteref">1</a>と<span hidden="">消</span>後文</p>';
    const text = readText(page(html));
    expect(text.chars).toBe('前文漢字と後文');
    const start = raw(html).indexOf('漢');
    const want = wanted({ quote: '漢字と', prefix: '前文', suffix: '後文' });
    expect(holds(text, { startChar: start, endChar: raw(html).indexOf('消') }, want)).toBe(true);
  });
});

describe('what stands around a new highlight', () => {
  const around = (html: string, from: string, to: string) => {
    const doc = page(html);
    return contextOf(doc, buildSectionText(doc), raw(html).indexOf(from), raw(html).indexOf(to) + to.length);
  };
  it('is what is on the reading line', () => {
    expect(around('<p>前文<ruby>漢<rt>かん</rt></ruby>字<a href="#n1" role="doc-noteref">1</a>と後文</p><p>次</p>', '漢', 'と')).toEqual({
      prefix: '前文', suffix: '後文\n次',
    });
  });
  it('keeps the paragraphs apart', () => {
    expect(around('<p>One.</p><p>Two.</p><p>Three.</p>', 'One.', 'Two.')).toEqual({ prefix: '', suffix: '\nThree.' });
  });
});

describe('a quotation without words that only a style hides', () => {
  const html = '<p>What came before it.</p><p>Visible <span class="gone">INVISIBLE </span>words here.</p><p>And what comes after.</p>';
  const text = raw(html);
  const anchor = { startChar: text.indexOf('Visible'), endChar: text.indexOf('here.') + 5 };
  const around = contextOf(page(html), buildSectionText(page(html)), anchor.startChar, anchor.endChar);
  const held = (quote: string) => holds(readText(page(html)), anchor, wanted({ quote, ...around }));
  it('is still at its place where the file is read without the style', () => {
    expect(held('Visible words here.')).toBe(true);
    expect(held('Visible INVISIBLE words here.')).toBe(true);
  });
  it('but no other words are', () => {
    expect(held('Visible word here.')).toBe(false);
    expect(held('words here. Visible')).toBe(false);
    expect(held('Visible')).toBe(true); // the rest could be hidden, for all that can be known here
  });
});

describe('finding a passage again', () => {
  it('finds it where the chapters are divided in another way', async () => {
    const { want } = note(B, '玄德引兵出城');
    const whole = [A + B];
    expect(at(whole, (await find(book(...whole), want))[0]!)).toBe('玄德引兵出城');
  });
  it('tells the same words apart by what stands around them', async () => {
    const whole = [A + B];
    const [first, second] = await find(book(...whole), note(A, '他笑了。').want, note(B, '他笑了。').want);
    expect(at(whole, first!)).toBe('他笑了。');
    expect(first!.startChar).toBeLessThan(second!.startChar);
  });
  it('finds it where the lines are joined', async () => {
    const lines = '<p>It was the best of times,</p><p>it was the worst of times,</p><p>it was the age of wisdom</p>';
    const joined = '<p>It was the best of times, it was the worst of times, it was the age of wisdom</p>';
    const { want } = note(lines, 'the worst of times,');
    expect(at([joined], (await find(book(joined), want))[0]!)).toBe('theworstoftimes,');
  });
  it('finds it beside a heading that is new', async () => {
    const before = '<p>且说次日清晨，玄德引兵出城，直到晚间方才回营歇息。</p><p>关公在后，张飞在前。</p><p>直取黄巾，斩获不计其数，大胜而归，众将皆来贺喜。</p>';
    const after = before.replace('<p>关公', '<h2>第三节</h2><p>关公');
    expect(at([after], (await find(book(after), note(before, '关公在后，张飞在前。').want))[0]!)).toBe('关公在后，张飞在前。');
  });
  it('leaves it alone where two places look the same', async () => {
    expect(await find(book(A, A), note(A, '他笑了。').want)).toEqual([null]);
  });
  it('takes the copy that is where the passage was in the book', async () => {
    const [places] = await candidates(book(A, A), note(A, '他笑了。').want);
    const was = (progress: number) =>
      thePlace(places!, (at: Found) => Math.abs(at.sectionIndex / 2 - progress))?.sectionIndex;
    expect(was(0.02)).toBe(0);
    expect(was(0.49)).toBe(1);
    expect(was(0.3)).toBeUndefined();
  });
  it('does not prefer a copy only because nothing comes after it', async () => {
    const song = '月落乌啼霜满天，江枫渔火对愁眠。姑苏城外寒山寺，';
    const line = `<p>他抬头唱道：${song}夜半钟声到客船。</p>`;
    const rest = '<p>众人听罢都叹息不已，纷纷离席而去，再没有人说话。</p>';
    const { want } = note(line + rest, '夜半钟声到客船。');
    const now = [`${line}<h2>插入的标题</h2>${rest}`, line];
    expect(await find(book(...now), want)).toEqual([null]);
    const [places] = await candidates(book(...now), want);
    expect(thePlace(places!, (at) => at.sectionIndex)?.sectionIndex).toBe(0);
  });
  it('leaves it alone where only the words are the same', async () => {
    expect(await find(book(B), note(A, '他笑了。').want)).toEqual([null]);
  });
  it('leaves it alone where its words were changed', async () => {
    expect(await find(book(A.replace('大势', '大事')), note(A, '天下大势').want)).toEqual([null]);
  });
  it('is not certain of anything while a section cannot be read', async () => {
    const result = await findPlaces(book(A, 'broken'), [note(A, '天下大势').want], new AbortController().signal);
    expect(result.unread).toEqual([1]);
  });
});
