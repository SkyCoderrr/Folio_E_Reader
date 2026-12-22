// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { BookSource } from '../../engine/book/BookSource';
import { findFootnote, noteLinkKind, readNote, type NoteNode } from './footnotes';

const parse = (body: string) =>
  new DOMParser().parseFromString(
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>t</title></head><body>${body}</body></html>`,
    'application/xhtml+xml',
  );
function bookOf(...bodies: string[]): BookSource {
  return {
    format: 'epub',
    metadata: { title: 't' },
    toc: [],
    sections: bodies.map((b, i) => ({
      id: `s${i}`,
      linear: true,
      size: b.length,
      load: async () => 'blob:x',
      unload: () => undefined,
      createDocument: async () => parse(b),
    })),
    resolveHref(href) {
      const [path, id] = href.split('#');
      const index = Number(path!.slice(1));
      return index < bodies.length
        ? { index, anchor: (d) => (id ? d.getElementById(id) : null) }
        : null;
    },
    splitTOCHref: (h) => h.split('#', 2) as [string, string?],
    destroy: () => undefined,
  };
}
const html = (nodes: NoteNode[]): string =>
  nodes
    .map((n) =>
      typeof n === 'string'
        ? n
        : `<${n.tag}${n.href ? ` href=${n.href}` : ''}>${html(n.children)}</${n.tag}>`,
    )
    .join('');
/** Opens the link with id "r" of the first section. */
async function open(...bodies: string[]) {
  const book = bookOf(...bodies);
  const doc = parse(bodies[0]!);
  const note = await findFootnote(book, 0, doc.getElementById('r')!);
  return note && { ...note, content: html(note.content) };
}
const kind = (body: string) => noteLinkKind(parse(body).getElementById('r')!);

describe('noteLinkKind', () => {
  it.each([
    ['<p>x<a id="r" epub:type="noteref" href="#n">see note</a></p>', 'note'],
    ['<p>x<a id="r" role="doc-noteref" href="#n">1</a></p>', 'note'],
    ['<p>x<sup><a id="r" href="#n">1</a></sup></p>', 'maybe'],
    ['<p>x<a id="r" href="#n"><sup>12</sup></a></p>', 'maybe'],
    ['<p>x <a id="r" href="#n">[3]</a></p>', 'maybe'],
    ['<p>他说〔<a id="r" href="#n">〔三〕</a></p>', null],
    ['<p>他说<a id="r" href="#n">〔3〕</a></p>', 'maybe'],
    ['<p>他说<sup><a id="r" href="#n">注3</a></sup></p>', 'maybe'],
    ['<p>x<a id="r" href="#n">1</a></p>', null], // a plain number: page or verse
    ['<p>see <a id="r" href="#n">chapter two</a></p>', null],
    ['<p>x<sup><a id="r" href="https://example.com/#n">1</a></sup></p>', null],
    ['<p>x<sup><a id="r" href="other">1</a></sup></p>', null],
    ['<p><sup><a id="r" href="#ref">1</a></sup> The note itself.</p>', null],
    ['<p>x<a id="r" epub:type="backlink" href="#n"><sup>1</sup></a></p>', null],
  ])('%s -> %s', (body, expected) => expect(kind(body)).toBe(expected));

  it('sees markers raised by a style sheet, in a rendered document', () => {
    document.body.innerHTML =
      '<style>.fn { vertical-align: super }</style><p>x<a class="fn" href="#n">*</a> <a href="#n">*</a></p>';
    expect([...document.querySelectorAll('a')].map(noteLinkKind)).toEqual(['maybe', null]);
  });
});

describe('findFootnote', () => {
  it('reads an EPUB 3 aside in another section, without its back link', async () => {
    const note = await open(
      '<p id="p">Text<a id="r" epub:type="noteref" href="s1#n1">1</a></p>',
      '<section epub:type="footnotes"><aside id="n1" epub:type="footnote"><p>A <em>fine</em> note. <a href="s0#p">↩</a></p></aside><aside id="n2" epub:type="footnote"><p>Other</p></aside></section>',
    );
    expect(note).toEqual({
      marker: '1',
      sectionIndex: 1,
      href: 's1#n1',
      content: '<p>A <em>fine</em> note. </p>',
    });
  });

  it('reads the Project Gutenberg shape: an anchor inside the note paragraph', async () => {
    const note = await open(
      '<p>Text<a id="r" href="s1#F1"><sup>[1]</sup></a> more</p>',
      '<div class="footnotes"><div class="footnote"><p><a id="F1" href="s0#r"><span class="label">[1]</span></a> First par.</p><p>Second par.</p></div><div class="footnote"><p>No</p></div></div>',
    );
    expect(note).toMatchObject({ marker: '1', content: '<p>First par.</p><p>Second par.</p>' });
  });

  it('reads list items, table rows, definition lists and empty anchors before the note', async () => {
    const ref = '<p>Text<sup><a id="r" href="s1#n">2</a></sup></p>';
    expect(
      await open(ref, '<ol><li>one</li><li id="n">two <a href="s0#r">back</a></li></ol>'),
    ).toMatchObject({ content: 'two ' });
    expect(
      await open(ref, '<table><tr><td id="n"><a href="s0#r">2</a></td><td>two</td></tr></table>'),
    ).toMatchObject({ content: '<div>two</div>' });
    expect(
      await open(
        ref,
        '<dl><dt id="n"><a href="s0#r">2</a></dt><dd>two <a href="s0#r">2</a></dd></dl>',
      ),
    ).toMatchObject({ content: 'two ' });
    expect(await open(ref, '<div><a id="n"></a><p>2. two</p></div>')).toMatchObject({
      content: '<p>two</p>',
    });
  });

  it('accepts a guessed note only with a back link or its own number', async () => {
    const ref = '<p>Text<sup><a id="r" href="s1#n">2</a></sup></p>';
    expect(await open(ref, '<p id="n">[2] The note.</p>')).toMatchObject({
      content: '<p>The note.</p>',
    });
    expect(await open(ref, '<p id="n">Unrelated paragraph.</p>')).toBeNull();
    expect(await open(ref, '<h2 id="n">2</h2><p>Chapter</p>')).toBeNull();
    // The other end of a back link: the middle of a paragraph of the text.
    expect(
      await open(
        '<p>See <sup><a id="r" href="s1#x">2</a></sup></p>',
        '<p>Long text<a id="x" href="s0#r"><sup>2</sup></a> goes on.</p>',
      ),
    ).toBeNull();
  });

  it('keeps a number that belongs to the sentence', async () => {
    const note = await open(
      '<p>T<a id="r" epub:type="noteref" href="#n">12</a></p><p id="n">12 men came.</p>',
    );
    expect(note?.content).toBe('<p>12 men came.</p>');
  });

  it('follows the link instead when the target is missing, a chapter or the list of notes', async () => {
    const ref = (h: string) => `<p>T<a id="r" epub:type="noteref" href="${h}">1</a></p>`;
    expect(await open(ref('s1#gone'), '<p>x</p>')).toBeNull();
    expect(await open(ref('s9#n'))).toBeNull();
    expect(
      await open(ref('s1#n'), '<section id="n" epub:type="footnotes"><p>x</p></section>'),
    ).toBeNull();
    expect(await open(ref('s1#n'), `<div id="n">${'word '.repeat(5000)}</div>`)).toBeNull();
  });
});

describe('readNote', () => {
  it('keeps only allow-listed structure: no scripts, attributes, ids, styles or remote images', () => {
    const doc = parse(
      '<aside id="n"><p id="x" class="c" style="color:red" onclick="alert(1)">Hi <script>alert(1)</script>' +
        '<img src="https://evil.example/t.gif" onerror="alert(1)" alt="a fig"/><b lang="fr" dir="ltr">mot</b>' +
        '<iframe src="x"/><style>p{}</style><a href="javascript:alert(1)">l</a><video src="x">v</video></p>' +
        '<h3>Head</h3><form><input value="q"/></form></aside>',
    );
    expect(readNote(doc.getElementById('n')!)).toEqual([
      {
        tag: 'p',
        children: [
          'Hi ',
          'a fig',
          { tag: 'b', lang: 'fr', dir: 'ltr', children: ['mot'] },
          { tag: 'a', href: 'javascript:alert(1)', children: ['l'] },
        ],
      },
      { tag: 'strong', children: ['Head'] },
    ]);
  });
});
