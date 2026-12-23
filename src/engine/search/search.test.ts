// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { BookSource, TocItem } from '../book/BookSource';
import { buildSectionText, rangeAtOffset, sectionString } from '../renderers/flow/sectionText';
import { findNearestSnippet } from '../renderers/flow/textOffsets';
import {
  BookSearcher,
  isSearchable,
  paintSearchHits,
  clearSearchHits,
  spanRange,
  lineAt,
  readingBlocks,
  type SearchHit,
  type SearchMatch,
} from '.';
import { foldText } from './fold';

const page = (body: string) =>
  `<!doctype html><html><head><title>T</title></head><body>${body}</body></html>`;

function bookOf(
  bodies: string[],
  toc: TocItem[] = [],
  extra: Partial<BookSource> = {},
): BookSource {
  return {
    format: 'epub',
    metadata: { title: 'T' },
    toc,
    sections: bodies.map((b, i) => ({
      id: `s${i}`,
      linear: true,
      size: b.length,
      load: async () => 'blob:x',
      unload: () => undefined,
      createDocument: async () => new DOMParser().parseFromString(page(b), 'text/html'),
    })),
    resolveHref(href) {
      const [path, id] = href.split('#');
      const index = Number(path!.slice(1));
      return Number.isInteger(index) && index < bodies.length
        ? { index, anchor: (d) => (id ? d.getElementById(id) : null) }
        : null;
    },
    splitTOCHref: (h) => h.split('#', 2) as [string, string?],
    destroy: () => undefined,
    ...extra,
  };
}

async function find(book: BookSource, query: string): Promise<SearchHit[]> {
  const searcher = new BookSearcher(book);
  const out: SearchMatch[] = [];
  for await (const b of searcher.search(query)) out.push(...b.matches);
  return searcher.describe(out);
}
/** The raw text a hit covers, read back through the renderers' own offset code. */
function covered(body: string, hit: SearchHit): string {
  const doc = new DOMParser().parseFromString(page(body), 'text/html');
  const t = buildSectionText(doc);
  const at = rangeAtOffset(doc, t, hit.locator.charOffset);
  const range = spanRange(doc, t, { charOffset: hit.locator.charOffset, length: hit.length })!;
  expect(range.startContainer).toBe(at.startContainer);
  expect(range.startOffset).toBe(at.startOffset);
  return range.toString();
}

describe('folding', () => {
  it.each([
    ['Café', 'cafe'],
    ['Cafe\u0301', 'cafe'],
    ['ＡＢＣ１２３', 'abc123'],
    ['ﬁne', 'fine'],
    ['Straße', 'strasse'],
    ['ΟΔΟΣ', 'οδοσ'],
    ['it’s “so” — yes…', 'it\'s "so" - yes...'],
    ['co\u00adoper\u200bate', 'cooperate'],
    ['a \n\t b\u00a0c\u3000d', 'a b c d'],
    ['Œuvre Łódź', 'oeuvre lodz'],
    ['ｶﾞ', 'ガ'],
    ['\u1112\u1161\u11ab', '한'],
    ['İstanbul', 'istanbul'],
    ['漢字\n漢字', '漢字漢字'],
  ])('%s -> %s', (raw, folded) => expect(foldText(raw).text).toBe(folded));

  it('keeps letters apart that are different letters', () => {
    expect(foldText('が').text).not.toBe(foldText('か').text);
    expect(foldText('कि').text).not.toBe(foldText('का').text);
    expect(foldText('각').text.startsWith(foldText('가').text)).toBe(false);
  });

  it('maps every folded unit to whole raw characters', () => {
    const raw = 'e\u0301ﬁ 𠮷ß\u00adx';
    const f = foldText(raw);
    const pieces = Array.from(f.starts, (s, i) => raw.slice(s, f.ends[i]));
    expect(pieces).toEqual(['e\u0301', 'ﬁ', 'ﬁ', ' ', '𠮷', '𠮷', 'ß', 'ß', 'x']);
  });

  it('asks for two letters, but one CJK character is enough', () => {
    expect(['a', ' a ', '', '  '].map(isSearchable)).toEqual([false, false, false, false]);
    expect(['ab', '猴', '한', 'の'].map(isSearchable)).toEqual([true, true, true, true]);
  });
});

describe('BookSearcher', () => {
  it('finds text across inline tags, source line breaks and entities, with exact offsets', async () => {
    const body = '<p>Skip</p><p>Down the <i>Rab</i>bit\n   Hole&nbsp;again</p>';
    const [hit, ...rest] = await find(bookOf([body]), 'rabbit hole again');
    expect(rest).toEqual([]);
    expect(covered(body, hit!)).toBe('Rabbit\n   Hole\u00a0again');
  });

  it('counts script and style text the way Locator.charOffset does', async () => {
    const body = '<style>p{}</style><script>needle</script><p>a needle</p>';
    const hits = await find(bookOf([body]), 'needle');
    expect(hits.map((h) => h.locator.charOffset)).toEqual([2]);
  });

  it('never matches across paragraphs or table cells, but does across <br>', async () => {
    const body =
      '<p>one</p><p>two</p><table><tr><td>three</td><td>four</td></tr></table>five<br>six';
    for (const q of ['onetwo', 'one two', 'three four', 'threefour'])
      expect(await find(bookOf([body]), q)).toEqual([]);
    expect(await find(bookOf([body]), 'five six')).toHaveLength(1);
  });

  it('reads through ruby annotations and skips hidden text', async () => {
    const body = '<p><ruby>東<rt>とう</rt>京<rt>きょう</rt></ruby>へ</p><p hidden="">東京</p>';
    const hits = await find(bookOf([body]), '東京へ');
    expect(hits).toHaveLength(1);
    expect(covered(body, hits[0]!)).toBe('東とう京きょうへ');
    expect(hits[0]!.excerpt).toEqual({ before: '', match: '東京へ', after: '' });
    expect(await find(bookOf([body]), 'きょう')).toEqual([]);
  });

  it('gives a locator the renderers re-anchor to the same character, also in repeated text', async () => {
    const body = `<p>x${'哈'.repeat(200)}猴${'哈'.repeat(200)}</p>`;
    const raw = sectionString(
      buildSectionText(new DOMParser().parseFromString(page(body), 'text/html')),
    );
    for (const h of await find(bookOf([body]), '哈哈哈')) {
      const { snippet, charOffset } = h.locator;
      if (snippet) expect(findNearestSnippet(raw, snippet, charOffset)).toBe(charOffset);
    }
  });

  it('labels hits with the chapter they are in, by #fragment offset inside one section', async () => {
    const toc = [
      { label: 'One', href: 's1#a' },
      { label: 'Two', href: 's1#b', subitems: [{ label: 'Two.i', href: 's2' }] },
    ];
    const book = bookOf(
      ['<p>fox</p>', '<h1 id="a">A</h1><p>fox</p><h1 id="b">B</h1><p>fox</p>', '<p>fox</p>'],
      toc,
    );
    const hits = await find(book, 'FOX');
    expect(hits.map((h) => [h.tocKey, h.chapter])).toEqual([
      [null, null],
      ['0', 'One'],
      ['1', 'Two'],
      ['1.0', 'Two.i'],
    ]);
    const p = hits.map((h) => h.locator.progress);
    expect(p).toEqual([...p].sort((a, b) => a - b));
    expect(Math.max(...p)).toBeLessThan(1);
  });

  it('cuts excerpts at words, inside the paragraph, and shorter for wide characters', async () => {
    const words =
      'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau';
    const [en] = await find(
      bookOf([`<h1>Head</h1><p>${words} NEEDLE ${words} ${words}</p>`]),
      'needle',
    );
    expect(en!.excerpt.match).toBe('NEEDLE');
    expect(en!.excerpt.before).toMatch(/^…(?:[a-z]+ )+$/);
    expect(words + ' ').toContain(en!.excerpt.before.slice(1));
    expect(en!.excerpt.after).toMatch(/[a-z]…$/);
    const [zh] = await find(bookOf([`<p>${'山水'.repeat(40)}猴${'山水'.repeat(80)}</p>`]), '猴');
    expect(zh!.excerpt.before.length).toBeLessThan(20);
    const [short] = await find(bookOf(['<h1>Head</h1><p>a needle b</p><p>Next</p>']), 'needle');
    expect(short!.excerpt).toEqual({ before: 'a ', match: 'needle', after: ' b' });
  });

  it('finds every match of a common word, as positions; excerpts only for those asked for', async () => {
    const searcher = new BookSearcher(bookOf(['<p>ab</p>', `<p>${'ab '.repeat(3000)}</p>`]));
    const matches: SearchMatch[] = [];
    for await (const b of searcher.search('ab')) matches.push(...b.matches);
    expect(matches).toHaveLength(3001);
    expect(matches[3000]).toEqual({ sectionIndex: 1, charOffset: 8997, length: 2 });
    const [first, last] = await searcher.describe([matches[0]!, matches[3000]!]);
    expect(first!.excerpt).toEqual({ before: '', match: 'ab', after: '' });
    expect(last).toMatchObject({ id: '1:8997', length: 2, locator: { charOffset: 8997 } });
  });

  it('stops when aborted, between sections and while one is being read', async () => {
    const abort = new AbortController();
    const book = bookOf(['<p>ab</p>', '<p>ab</p>', '<p>ab</p>']);
    const create = vi.spyOn(book.sections[1]!, 'createDocument').mockImplementation(async () => {
      abort.abort();
      return new DOMParser().parseFromString(page('<p>ab</p>'), 'text/html');
    });
    const seen: number[] = [];
    for await (const b of new BookSearcher(book).search('ab', { signal: abort.signal }))
      seen.push(b.sectionIndex);
    expect(seen).toEqual([0]);
    expect(create).toHaveBeenCalledOnce();
  });

  it('reports a section it cannot read and carries on; reads each section once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const book = bookOf(['<p>ab</p>', '<p>ab</p>', '<p>ab</p>']);
    book.sections[1]!.createDocument = () => Promise.reject(new Error('zip'));
    const read = vi.spyOn(book.sections[2]!, 'createDocument');
    const searcher = new BookSearcher(book);
    const run = async () => {
      const out: unknown[] = [];
      for await (const b of searcher.search('ab'))
        out.push([b.sectionIndex, b.matches.length, b.failed, b.progress === 1]);
      return out;
    };
    const expected = [
      [0, 1, false, false],
      [1, 0, true, false],
      [2, 1, false, true],
    ];
    expect(await run()).toEqual(expected);
    expect(await run()).toEqual(expected);
    expect(read).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('reads broken XHTML the way the renderer shows it', async () => {
    const book = bookOf(['']);
    const broken =
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>a needle<br></p></body></html>';
    let type: DOMParserSupportedType = 'application/xhtml+xml';
    const load = vi.fn(async () => ((type = 'text/html'), 'blob:x')); // as foliate's loader does
    const unload = vi.fn();
    Object.assign(book.sections[0]!, {
      load,
      unload,
      createDocument: async () => new DOMParser().parseFromString(broken, type),
    });
    expect((await find(book, 'needle')).map((h) => h.locator.charOffset)).toEqual([2]);
    expect(load).toHaveBeenCalledOnce();
    expect(unload).toHaveBeenCalledOnce();
  });
});

describe('readingBlocks', () => {
  /** What a selection of the text from `from` to the end of `to` looks up, and what it finds. */
  const select = async (body: string, from: string, to: string) => {
    const doc = new DOMParser().parseFromString(page(body), 'text/html');
    const text = buildSectionText(doc);
    const raw = sectionString(text);
    const range = rangeAtOffset(doc, text, raw.indexOf(from));
    const end = rangeAtOffset(doc, text, raw.indexOf(to) + to.length - 1);
    range.setEnd(end.startContainer, end.startOffset + 1);
    const blocks = readingBlocks(doc, range);
    return [blocks, blocks.length === 1 ? (await find(bookOf([body]), blocks[0]!)).length : 0];
  };

  it('leaves out ruby readings and hidden text, so that the selection is found', async () => {
    const ruby = '<p>x<ruby>猴<rt>hóu</rt>王<rt>wáng</rt></ruby>在</p>';
    expect(await select(ruby, '猴', '王')).toEqual([['猴王'], 1]);
    expect(await select('<p>one <b hidden>no</b> two</p>', 'one', 'two')).toEqual([['one two'], 1]);
  });
  it('reads line breaks as the search does', async () => {
    expect(await select('<p>漢字\n漢字 a\n b</p>', '漢', 'b')).toEqual([['漢字漢字 a b'], 1]);
    expect(await select('<p>five<br>six</p>', 'five', 'six')).toEqual([['five six'], 1]);
  });
  it('gives one text for each paragraph', async () => {
    const body = '<h1>Setting out</h1>\n<p>The party left</p>';
    expect(await select(body, 'out', 'The')).toEqual([['out', 'The'], 0]);
    // A triple click selects up to the start of the next paragraph.
    const doc = new DOMParser().parseFromString(page(body), 'text/html');
    const range = doc.createRange();
    range.setStart(doc.querySelector('h1')!.firstChild!, 0);
    range.setEnd(doc.querySelector('p')!, 0);
    expect(readingBlocks(doc, range)).toEqual(['Setting out']);
  });
});

describe('paintSearchHits', () => {
  it('registers exact ranges in the document, replaces them, and clears', () => {
    document.body.innerHTML = '<p>one <b>two</b> three two</p>';
    class FakeHighlight {
      ranges: Range[];
      priority = 0;
      constructor(...r: Range[]) {
        this.ranges = r;
      }
    }
    const highlights = new Map<string, FakeHighlight>();
    vi.stubGlobal('Highlight', FakeHighlight);
    vi.stubGlobal('CSS', { highlights });
    const text = () => [...highlights].map(([k, h]) => [k, h.ranges.map(String)]);
    const colors = { current: 'gold', others: 'khaki', underline: 'gold', ink: 'black', othersInk: 'black' };
    const others = [
      { charOffset: 4, length: 3 },
      { charOffset: 14, length: 3 },
    ];
    expect(paintSearchHits(document, { current: others[0]!, others, colors })).toBe(true);
    expect(text()).toEqual([
      ['folio-search-other', ['two']],
      ['folio-search-current', ['two']],
    ]);
    paintSearchHits(document, { current: { charOffset: 2, length: 7 }, colors });
    expect(text()).toEqual([['folio-search-current', ['e two t']]]);
    expect(document.querySelectorAll('#er-search')).toHaveLength(1);
    // The line above is what the note of a highlight never has.
    expect(document.querySelector('#er-search')!.textContent).toMatch(/current\) \{[^}]*underline overline/);
    clearSearchHits(document);
    expect(highlights.size).toBe(0);
    expect(document.querySelector('#er-search')).toBeNull();
    vi.unstubAllGlobals();
    expect(paintSearchHits(document, { current: others[0]!, colors })).toBe(false);
  });
});

describe('lineAt', () => {
  const lineOf = (body: string, from: string) => {
    const doc = new DOMParser().parseFromString(page(body), 'text/html');
    return lineAt(doc, sectionString(buildSectionText(doc)).indexOf(from));
  };
  const INVITATION =
    '<p>The Footman said, in a solemn tone, “For the Duchess. An invi\u00adtation from the Queen to play croquet.”</p>';

  it('begins at the start of a word and ends with a whole one, with an ellipsis where it is cut', () => {
    expect(lineOf(INVITATION, 'emn tone')).toBe(
      '…solemn tone, “For the Duchess. An invitation from the…',
    );
    expect(lineOf(INVITATION, 'tation')).toBe('…invitation from the Queen to play croquet.”');
    expect(lineOf(INVITATION, 'The Foot')).toMatch(/^The Footman .*[a-z.”]…$/);
  });

  it('goes on into the next paragraph, and not back into the one before', () => {
    expect(lineOf('<h1>One</h1><p>It was</p><p>a dark night.</p>', 'It was')).toBe('It was a dark night.');
  });

  it('cuts Chinese between any two characters, and never needs more than 60', () => {
    const line = lineOf(`<p>${'混沌未分天地亂，茫茫渺渺無人見。'.repeat(6)}</p>`, '地亂');
    expect(line).toMatch(/^…地亂，茫茫.*…$/);
    expect(line).toHaveLength(31);
    expect(Array.from(lineOf(`<p>x ${'word '.repeat(60)}</p>`, 'ord')).length).toBeLessThanOrEqual(60);
  });

  it('is empty where no text is', () => {
    const empty = new DOMParser().parseFromString(page('<p></p>'), 'text/html');
    expect(lineAt(empty, 0)).toBe('');
  });
});
