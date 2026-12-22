// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { readPassage } from './passage';

afterEach(() => document.body.replaceChildren());

/** `[` and `]` in the markup are the ends of the selection. `live`: in a page with styles. */
function select(html: string, live = false) {
  let doc: Document;
  if (live) {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    doc = frame.contentDocument!;
    doc.body.innerHTML = html;
  } else doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const range = doc.createRange();
  const walker = doc.createTreeWalker(doc.body, 4);
  const ends: [Text, number][] = [];
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null)
    for (const mark of ['[', ']']) {
      const at = n.data.indexOf(mark);
      if (at < 0) continue;
      n.deleteData(at, 1);
      ends.push([n, at]);
    }
  range.setStart(...ends[0]!);
  range.setEnd(...ends[1]!);
  return readPassage(doc, range, 3);
}
const paragraphs = (html: string, live = false) => select(html, live)?.paragraphs;

describe.each([
  ['parsed', false],
  ['live', true],
])('a %s page', (_, live) => {
  it('keeps the paragraphs and drops the white space of the source', () => {
    expect(
      paragraphs(
        '<h2>One</h2>\n<p>It [was\n  <em>a</em> dark</p>\n<p></p><div><p>and stormy] night</p></div>',
        live,
      ),
    ).toEqual(['was a dark', 'and stormy']);
  });
  it('leaves out ruby readings, hidden text and the numbers of notes', () => {
    expect(
      paragraphs(
        '<p>[<ruby>猴<rp>(</rp><rt>hóu</rt><rp>)</rp>王<rt>wáng</rt></ruby>在此<sup><a href="#n1">1</a></sup>。' +
          '<span hidden="">secret</span>\n山高]</p>',
        live,
      ),
    ).toEqual(['猴王在此。山高']);
  });
  it('keeps the lines of a poem; an empty line parts paragraphs', () => {
    expect(
      paragraphs('<p>[春眠不觉晓，<br/>\n处处闻啼鸟。<br/><br/>夜来风雨声]</p>', live),
    ).toEqual(['春眠不觉晓，\n处处闻啼鸟。', '夜来风雨声']);
    expect(paragraphs('<pre>[one\ntwo]</pre>', live)).toEqual(['one\ntwo']);
  });
  it('drops indents and soft hyphens, keeps no-break spaces and emoji whole', () => {
    expect(paragraphs('<p>[　　a\u00adb\u00a0! 👩‍🚀]</p>', live)).toEqual(['ab\u00a0! 👩‍🚀']);
  });
});

it('goes by how the page shows its elements', () => {
  expect(
    paragraphs(
      '<p><span style="display:block">[one</span><span style="display:block">two</span><i style="display:none">x</i>three]</p>',
      true,
    ),
  ).toEqual(['one', 'two', 'three']);
});

it('says where it is, without the space around it, and how the text goes on', () => {
  const p = select('<p lang="zh">甲。[ 乙丙 ]丁戊</p><p>己</p>')!;
  expect(p).toMatchObject({ sectionIndex: 3, start: 3, end: 5, probe: '乙丙 丁戊', lang: 'zh' });
});

it('is nothing where there is nothing to read', () => {
  expect(select('<p>a[ </p><p> ]b</p>')).toBeNull();
  // Ends on an element boundary: the next paragraph is not part of it.
  const doc = new DOMParser().parseFromString('<p>one</p><p>two</p>', 'text/html');
  const range = doc.createRange();
  range.setStart(doc.querySelector('p')!.firstChild!, 0);
  range.setEnd(doc.querySelectorAll('p')[1]!, 0);
  expect(readPassage(doc, range, 0)?.paragraphs).toEqual(['one']);
});
