// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { buildSectionText, mediaAt, rangeTop } from '../flow/sectionText';
import { columnOfTarget, firstVisibleInColumn } from './pagedAnchor';
import type { PagedGeometry } from './pagedMath';

const g = { pitch: 1000, textW: 900, textH: 700 } as PagedGeometry;
const LINE = 30;
/** Where each element with an id is laid out: its page and the distance from the top. */
let laid: Record<string, [page: number, y: number]>;
const rectOf = (el: Element | null) => {
  const at = laid[el?.closest('[id]')?.id ?? ''];
  return at ? new DOMRect(at[0] * g.pitch, at[1], 100, 20) : new DOMRect();
};
const originals = { el: Element.prototype.getClientRects, box: Element.prototype.getBoundingClientRect, range: Range.prototype.getClientRects };
beforeEach(() => {
  Element.prototype.getClientRects = function () { return [rectOf(this)] as unknown as DOMRectList; };
  Element.prototype.getBoundingClientRect = function () { return rectOf(this); };
  Range.prototype.getClientRects = function () { return [rectOf(this.startContainer.parentElement)] as unknown as DOMRectList; };
});
afterEach(() => {
  Element.prototype.getClientRects = originals.el;
  Element.prototype.getBoundingClientRect = originals.box;
  Range.prototype.getClientRects = originals.range;
  document.body.replaceChildren();
  delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint;
});
const startOf = (page: number) => {
  const range = firstVisibleInColumn(document, buildSectionText(document), page, g, LINE, 20);
  return mediaAt(range)?.id ?? range.startContainer.parentElement?.id;
};

it('each picture page is at its own picture, not at the text pages further on', () => {
  document.body.innerHTML = '<p id="a">before</p><img id="one"><img id="two"><p id="b">after</p>';
  laid = { a: [0, 10], one: [1, 0], two: [2, 0], b: [3, 10] };
  expect([0, 1, 2, 3].map(startOf)).toEqual(['a', 'one', 'two', 'b']);
});

it('a picture above the text of its page counts, one below it does not', () => {
  document.body.innerHTML = '<p id="a">before</p><img id="top"><p id="b">under it</p><p id="c">text</p><img id="low">';
  laid = { a: [0, 10], top: [1, 0], b: [1, 300], c: [2, 5], low: [2, 200] };
  expect([1, 2].map(startOf)).toEqual(['top', 'c']);
});

it('a picture page after the last text is at its picture', () => {
  document.body.innerHTML = '<p id="a">the end</p><img id="back">';
  laid = { a: [0, 10], back: [1, 0] };
  expect(startOf(1)).toBe('back');
});

/**
 * Text set in lines of `perLine` characters of 20 px, `lines` to a page. The caret lands behind the
 * letters one em into the line, as in the browser.
 */
const setText = (html: string, perLine: number, lines: number) => {
  document.body.innerHTML = html;
  const text = buildSectionText(document);
  const spot = (at: number) => {
    const line = Math.floor(at / perLine);
    return { x: Math.floor(line / lines) * g.pitch + (at % perLine) * 20, y: (line % lines) * LINE + 5 };
  };
  Range.prototype.getClientRects = function () {
    if (this.collapsed) return [] as unknown as DOMRectList;
    const { x, y } = spot(text.starts[text.nodes.indexOf(this.startContainer as Text)]! + this.startOffset);
    return [new DOMRect(x, y, 20 * (this.endOffset - this.startOffset), 20)] as unknown as DOMRectList;
  };
  Object.assign(document, {
    caretPositionFromPoint: (x: number, y: number) => {
      const page = Math.floor(x / g.pitch);
      const at = (page * lines + Math.floor(y / LINE)) * perLine + Math.round((x - page * g.pitch) / 20);
      const i = text.starts.findLastIndex((start) => start < at || at === 0);
      return { offsetNode: text.nodes[i], offset: at - text.starts[i]! };
    },
  });
  return (page: number) => {
    const { startContainer, startOffset } = firstVisibleInColumn(document, text, page, g, LINE, 40);
    return text.nodes.map((n) => n.data).join('').slice(text.starts[text.nodes.indexOf(startContainer as Text)]! + startOffset);
  };
};

it('a page that goes on in the middle of a paragraph is at its first letter, not one em further on', () => {
  const latin = 'Whatever the lantern swung ';
  const first = setText(`<p>${'x'.repeat(40)}${latin}</p>`, 10, 2);
  expect(first(2).startsWith('Whatever')).toBe(true);
  const cjk = setText(`<p>${'天'.repeat(20)}闕，必有多事之秋</p>`, 10, 2);
  expect(cjk(1).startsWith('闕，必有多')).toBe(true);
});

it('also when a drop cap or a tag divides the word, and with characters outside the basic plane', () => {
  expect(setText(`<p>${'x'.repeat(19)} </p><p><b>I</b><i>T</i> is a truth</p>`, 10, 2)(1).startsWith('IT is')).toBe(true);
  expect(setText(`<p>${'天'.repeat(20)}\u{20000}闕必有多</p>`, 10, 2)(1).startsWith('\u{20000}闕')).toBe(true);
});

it('a page that starts inside a word or between two Chinese characters is that page, not the one before', () => {
  document.body.innerHTML = '<p>ignorant</p>';
  const node = document.querySelector('p')!.firstChild as Text;
  const end = new DOMRect(880, 600, 0, 20);
  // As Chromium has it: the empty range is on both lines, and "r" has the box of the hyphen as well.
  Range.prototype.getClientRects = function () {
    const first = new DOMRect(this.startOffset * 10, 600, 10, 20);
    const over = new DOMRect(1000 + (this.startOffset - 4) * 10, 5, 10, 20);
    if (this.startOffset !== 4) return [this.startOffset < 4 ? first : over] as unknown as DOMRectList;
    return (this.collapsed ? [end, new DOMRect(1000, 5, 0, 20)] : [new DOMRect(880, 600, 7, 20), over]) as unknown as DOMRectList;
  };
  const range = document.createRange();
  range.setStart(node, 4);
  range.collapse(true);
  expect(columnOfTarget(range, g)).toBe(1);
  expect(rangeTop(range)).toBe(5);
  // The caret one em into the line finds its way back to the "r".
  Object.assign(document, { caretPositionFromPoint: () => ({ offsetNode: node, offset: 6 }) });
  expect(firstVisibleInColumn(document, buildSectionText(document), 1, g, LINE, 20).startOffset).toBe(4);
});
