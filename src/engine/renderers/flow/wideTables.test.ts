// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { FIT_ATTR, WIDE_ATTR } from './frameCss';
import { fitWideContent } from './wideTables';

const PAGE = 720;
let page = PAGE;
/** Left edge and natural width of each element; the marks do in this layout what they do in CSS. */
let boxes: Record<string, [left: number, width: number]>;
const right = (el: Element): number => {
  const [left, width] = boxes[el.id] ?? [0, 0];
  return el.hasAttribute(FIT_ATTR) || el.hasAttribute(WIDE_ATTR) ? Math.min(page, left + width) : left + width;
};
const lay = (html: string, at: typeof boxes) => {
  document.body.innerHTML = html;
  boxes = at;
  const define = (el: Element, k: string, get: () => number) => Object.defineProperty(el, k, { get, configurable: true });
  define(document.body, 'clientWidth', () => page);
  define(document.documentElement, 'clientWidth', () => page);
  define(document.documentElement, 'scrollWidth', () => Math.max(page, ...Object.keys(boxes).map((id) => right(document.getElementById(id)!))));
  for (const id of Object.keys(boxes)) {
    const el = document.getElementById(id)!;
    const left = boxes[id]![0];
    el.getBoundingClientRect = () => ({ left, right: right(el) }) as DOMRect;
    for (const k of ['offsetWidth', 'clientWidth']) define(el, k, () => right(el) - left);
  }
};
const marks = () => Object.fromEntries(Object.keys(boxes).map((id) => {
  const el = document.getElementById(id)!;
  return [id, el.hasAttribute(WIDE_ATTR) ? 'wide' : el.hasAttribute(FIT_ATTR) ? 'fit' : ''];
}));
beforeEach(() => { page = PAGE; });

it('marks a table that cannot fit, leaves one that does, and takes the mark back when there is room', () => {
  lay('<table id="w"><tr><td><table id="in"></table></td></tr></table><table id="f"></table>', { w: [0, 2100], in: [0, 0], f: [0, 720] });
  fitWideContent(document);
  expect(marks()).toEqual({ w: 'wide', in: '', f: '' });
  document.getElementById('w')!.scrollLeft = 300;
  fitWideContent(document);
  expect(marks().w).toBe('wide');
  expect(document.getElementById('w')!.scrollLeft).toBe(300);
  page = 2200;
  fitWideContent(document);
  expect(marks().w).toBe('');
});

it('a table inside a padded box is cut off by the edge of the page, not by its own width', () => {
  lay('<div id="pad" style="padding: 0 40px"><table id="t"></table></div>', { pad: [0, 720], t: [40, 686] });
  fitWideContent(document);
  expect(marks()).toEqual({ pad: '', t: 'wide' });
});

it('holds only the boxes that are too wide to the column', () => {
  lay('<div id="big"><p id="in"></p></div><div id="narrow"></div>', { big: [0, 900], in: [0, 850], narrow: [180, 360] });
  fitWideContent(document);
  expect(marks()).toEqual({ big: 'fit', in: 'fit', narrow: '' });
});
