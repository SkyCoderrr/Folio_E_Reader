// @vitest-environment jsdom
/** A picture has no characters: which chapter it belongs to is decided by where it stands. */
import { expect, it } from 'vitest';
import type { BookSource } from '../book/BookSource';
import { contentsAnchors } from '../../features/toc/tocOffsets';
import { createLocatorBridge } from '../locator';
import { locatorOf } from './flow/flowAnchor';
import { buildSectionText, rangeBefore } from './flow/sectionText';

/** The locator of `picture` in `html`, where the contents lead to every element with an id. */
function offsetAt(html: string, picture = 'img') {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = html;
  const text = buildSectionText(doc);
  const ids = [...doc.querySelectorAll('[id]')].map((el) => el.id);
  const source = {
    toc: ids.map((id) => ({ label: id, href: `0#${id}` })),
    sections: [{}],
    resolveHref: (href: string) => ({ index: 0, anchor: (d: Document) => d.getElementById(href.slice(2)) }),
  } as unknown as BookSource;
  const bridge = createLocatorBridge(1, () => [text.total], contentsAnchors(source));
  const range = rangeBefore(doc.querySelector(picture)!);
  const at = locatorOf({ frameAt: () => ({ text: () => text }) as never }, { index: 0, range, viewportY: 0, fraction: 0 }, [text.total], bridge, false);
  return at;
}

it('a picture at the end of a chapter counts as the end of that chapter, and keeps the words after it', () => {
  const at = offsetAt('<h2 id="a">One</h2><p>first</p><img><h2 id="b">Two</h2><p>second</p>');
  expect(at.charOffset).toBe('Onefirst'.length - 1);
  expect(at.snippet).toMatch(/^Two/);
});

it('also with several entries at that place, the innermost of them wrapping the heading', () => {
  expect(offsetAt('<h2 id="a">One</h2><p>first</p><img><div id="p"><h2 id="b">Two</h2></div>').charOffset).toBe('Onefirst'.length - 1);
});

it('a picture under or inside the start of a chapter belongs to it', () => {
  expect(offsetAt('<h2 id="a">One</h2><p>first</p><a id="b"></a><img><h2>Two</h2>').charOffset).toBe('Onefirst'.length);
  expect(offsetAt('<h2 id="a">One</h2><p>first</p><div id="b"><img><h2>Two</h2></div>').charOffset).toBe('Onefirst'.length);
  // Two entries around it: it is past the first of them.
  expect(offsetAt('<h2 id="a">One</h2><p>first</p><a id="b"></a><img><h2 id="c">Two</h2>').charOffset).toBe('Onefirst'.length);
});

it('a picture in the middle of a chapter, and one before all text, stay with the text below them', () => {
  expect(offsetAt('<h2 id="a">One</h2><p>first</p><img><p>second</p><h2 id="b">Two</h2>').charOffset).toBe('Onefirst'.length);
  expect(offsetAt('<img><h2 id="a">One</h2>').charOffset).toBe(0);
});
