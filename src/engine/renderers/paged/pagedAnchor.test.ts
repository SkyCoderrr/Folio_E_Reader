// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { buildSectionText, mediaAt } from '../flow/sectionText';
import { firstVisibleInColumn } from './pagedAnchor';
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
