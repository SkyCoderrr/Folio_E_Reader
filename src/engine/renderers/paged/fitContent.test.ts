// @vitest-environment jsdom
/**
 * Counting pages (contentExtent) and fitting wide content (fitContent) on a tiny layout model:
 * jsdom has none, so each element carries its boxes in data-rects ("column x width; ..."), and wide
 * tables react to the marks the way the CSS in pagedCss.ts makes them react in a browser.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { contentColumns } from './contentExtent';
import { FIT_ATTR, fitContent, markSoloImages, SOLO_ATTR } from './fitContent';

const g = { pitch: 700, textW: 600 };
const rect = (left: number, width: number): DOMRect =>
  ({ left, width, right: left + width, top: 0, height: 20, bottom: 20 }) as DOMRect;
const boxes = (el: Element | null): DOMRect[] =>
  (el?.getAttribute('data-rects') ?? '')
    .split(';')
    .filter((s) => s.trim())
    .map((s) => {
      const [col, x, width] = s.trim().split(/\s+/).map(Number) as [number, number, number];
      return rect(col * g.pitch + x, width);
    });
const list = (r: DOMRect[]): DOMRectList => r as unknown as DOMRectList;

/** Table widths: [as published, wrapped, with broken words], scaled by zoom. */
const tableWidths = new Map<Element, [number, number, number]>();
const own = (el: Element): DOMRect[] => {
  const widths = tableWidths.get(el);
  if (!widths) return el.getAttribute(FIT_ATTR) === 'box' ? boxes(el).map((r) => rect(r.left, Math.min(r.width, g.textW))) : boxes(el);
  const fit = el.getAttribute(FIT_ATTR);
  const zoom = Number((el as HTMLElement).style.getPropertyValue('zoom') || 1);
  return [rect(0, widths[fit === 'break' ? 2 : fit === 'wrap' ? 1 : 0] * zoom)];
};

beforeEach(() => {
  tableWidths.clear();
  document.body.innerHTML = '';
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return list(own(this));
  });
  Range.prototype.getClientRects = function () {
    const c = this.startContainer;
    // Text runs where data-text says, else in its parent's boxes.
    const ofText = (n: Node): DOMRect[] => {
      const el = n.parentElement!;
      const text = el.getAttribute('data-text');
      return text && !el.hasAttribute(FIT_ATTR) ? [rect(0, Number(text))] : own(el);
    };
    if (c.nodeType === 3) return list(ofText(c));
    const inside = (n: Node): DOMRect[] =>
      n.nodeType === 3 ? ofText(n) : n.nodeType === 1 ? [...own(n as Element), ...[...n.childNodes].flatMap(inside)] : [];
    return list([...c.childNodes].slice(this.startOffset, this.endOffset).flatMap(inside));
  };
  Range.prototype.getBoundingClientRect = function () {
    const all = [...this.getClientRects()];
    const right = Math.max(0, ...all.map((r) => r.right));
    return { left: 0, right, width: right, height: 20 } as DOMRect;
  };
});

const columns = (html: string): number => {
  document.body.innerHTML = html;
  return contentColumns(document, g);
};

describe('contentColumns: pages are counted by what is printed on them (renderer-paged-8)', () => {
  it('blank paragraphs and zero-width characters at the end make no page', () => {
    expect(columns('<p data-rects="0 0 600; 1 0 600">text</p><p data-rects="2 0 600">&nbsp;</p><p data-rects="2 0 600">\u200b</p>')).toBe(2);
    expect(columns('<p data-rects="0 0 600">text</p><p data-rects="1 0 600">\u3000</p>')).toBe(1);
  });
  it('the line box under a full-height image makes no page', () => {
    expect(columns('<div data-rects="0 0 600; 1 0 600"><img data-rects="0 0 400"></div>')).toBe(1);
  });
  it('text, images, rules and bordered boxes do', () => {
    expect(columns('<p data-rects="0 0 600">a</p><p data-rects="2 0 600">b</p>')).toBe(3);
    expect(columns('<p data-rects="0 0 600">a</p><img data-rects="1 0 300">')).toBe(2);
    expect(columns('<p data-rects="0 0 600">a</p><hr data-rects="1 0 300">')).toBe(2);
    expect(columns('<p data-rects="0 0 600">a</p><div style="border: 1px solid" data-rects="1 0 300"></div>')).toBe(2);
  });
  it('an earlier node may reach further than the last one', () => {
    expect(columns('<p data-rects="0 0 600; 2 0 600">a</p><p data-rects="1 0 600">b</p>')).toBe(3);
  });
  it('what is too wide for its column does not add pages; nothing at all is one page', () => {
    expect(columns('<pre data-rects="0 0 3000">code</pre>')).toBe(1);
    expect(columns('')).toBe(1);
    expect(columns('<p data-rects="0 0 600; 1 0 600">&nbsp;</p>')).toBe(1);
  });
});

describe('contentColumns: lines that hang out to the left', () => {
  it('a last page with nothing but a hanging line is a page', () => {
    expect(columns('<p data-rects="0 0 600">a</p><p data-rects="1 -20 200">b</p>')).toBe(2);
    expect(columns('<p data-rects="0 0 600">a</p><p data-rects="1 -60 40">b</p>')).toBe(2);
    expect(columns('<p data-rects="0 0 600">a</p><img data-rects="2 -30 300">')).toBe(3);
  });
  it('still adds no page for what is only too wide', () => {
    expect(columns('<p data-rects="0 -20 200">a</p><pre data-rects="0 -20 3000">code</pre>')).toBe(1);
  });
  it('reads styles only where they can matter, also when the chapter ends in blank pages', () => {
    const styles = vi.spyOn(window, 'getComputedStyle');
    const text = Array.from({ length: 300 }, (_, i) => `<p data-rects="${Math.floor(i / 100)} 0 600"><i data-rects="${Math.floor(i / 100)} 0 90">x</i></p>`);
    expect(columns(text.join('') + '<p data-rects="3 0 600">&nbsp;</p>'.repeat(20))).toBe(3);
    expect(styles.mock.calls.length).toBeLessThan(80);
    styles.mockRestore();
  });
});

describe('fitContent: nothing is painted over the next page (renderer-paged-2)', () => {
  const table = (widths: [number, number, number]): HTMLElement => {
    document.body.innerHTML = '<table><tbody><tr><td>x</td></tr></tbody></table>';
    const el = document.querySelector('table')!;
    tableWidths.set(el, widths);
    return el;
  };
  const width = (el: Element): number => el.getClientRects()[0]!.width;

  it('leaves what fits alone, also a paragraph split over two pages', () => {
    document.body.innerHTML = '<p data-rects="0 0 600; 1 0 600">a</p><div data-rects="1 20 580">b</div>';
    fitContent(document, g, true);
    expect(document.querySelector(`[${FIT_ATTR}]`)).toBeNull();
  });
  it('a table first wraps, then shrinks, and breaks words only when it would get too small', () => {
    let el = table([1400, 500, 300]);
    fitContent(document, g, true);
    expect(el.getAttribute(FIT_ATTR)).toBe('wrap');
    expect(el.style.getPropertyValue('zoom')).toBe('');
    el = table([1400, 800, 300]);
    fitContent(document, g, true);
    expect(el.getAttribute(FIT_ATTR)).toBe('wrap');
    expect(width(el)).toBeLessThanOrEqual(g.textW);
    el = table([2400, 2000, 900]);
    fitContent(document, g, true);
    expect(el.getAttribute(FIT_ATTR)).toBe('break');
    expect(width(el)).toBeLessThanOrEqual(g.textW);
  });
  it('even a table with more columns than fit any other way ends inside the page', () => {
    const el = table([5000, 4000, 2500]);
    fitContent(document, g, true);
    expect(width(el)).toBeLessThanOrEqual(g.textW);
  });
  it('limits boxes, and wraps a nowrap line whose block itself is not too wide', () => {
    document.body.innerHTML =
      '<div id="a" data-rects="0 0 1500">x</div><p id="b" style="white-space: nowrap" data-rects="0 0 600" data-text="2000">x</p><p id="c" data-rects="0 0 600">x</p>';
    fitContent(document, g, true);
    expect([...document.querySelectorAll(`[${FIT_ATTR}="box"]`)].map((e) => e.id)).toEqual(['a', 'b']);
  });
  it('content with a small negative margin fits: it is not made smaller on later pages', () => {
    document.body.innerHTML =
      '<table data-rects="1 -7 500"><tbody><tr><td data-rects="1 -7 500">x</td></tr></tbody></table><div data-rects="2 -20 620">x</div><p data-rects="1 -27 200">x</p>';
    fitContent(document, g, true);
    expect(document.querySelector(`[${FIT_ATTR}]`)).toBeNull();
  });
  it('a table that is only pushed aside never becomes too small to read', () => {
    document.body.innerHTML = '<table data-rects="1 550 400"><tbody><tr><td>x</td></tr></tbody></table>';
    fitContent(document, g, true);
    expect(Number(document.querySelector('table')!.style.getPropertyValue('zoom'))).toBeGreaterThanOrEqual(0.6);
  });
  it('formulas are measured by their content and scaled, wherever their own box ends', () => {
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const math = this.closest('math') as HTMLElement;
      const zoom = Number(math.style.getPropertyValue('zoom') || 1);
      const r = boxes(this)[0]!;
      return this === math ? r : rect(r.left, r.width * zoom);
    });
    document.body.innerHTML =
      '<i id="a" data-rects="1 0 600"><b data-rects="1 0 800"></b></i><i id="b" data-rects="0 0 300"><b data-rects="0 0 300"></b></i>';
    // jsdom gives MathML elements no `style`.
    for (const i of [...document.querySelectorAll('i')]) {
      const math = document.createElement('math');
      for (const { name, value } of [...i.attributes]) math.setAttribute(name, value);
      math.append(...i.childNodes);
      i.replaceWith(math);
    }
    fitContent(document, g, true);
    const [a, b] = [...document.querySelectorAll<HTMLElement>('math')];
    expect(a!.getAttribute(FIT_ATTR)).toBe('wrap');
    expect(Number(a!.style.getPropertyValue('zoom'))).toBe(0.75);
    expect(b!.hasAttribute(FIT_ATTR)).toBe(false);
    // Much too long: its terms go on several lines at full size.
    a!.firstElementChild!.setAttribute('data-rects', '1 0 2400');
    vi.mocked(Element.prototype.getClientRects).mockImplementation(function (this: Element) {
      return list([rect(700, a!.getAttribute(FIT_ATTR) === 'break' ? 590 : 2400)]);
    });
    fitContent(document, g, true);
    expect(a!.getAttribute(FIT_ATTR)).toBe('break');
    expect(a!.style.getPropertyValue('zoom')).toBe('');
    spy.mockRestore();
  });
  it('starts over when the page or the style changed', () => {
    const el = table([1400, 800, 300]);
    fitContent(document, g, true);
    tableWidths.set(el, [500, 500, 300]); // smaller text
    fitContent(document, g, true);
    expect(el.hasAttribute(FIT_ATTR)).toBe(false);
    expect(el.style.getPropertyValue('zoom')).toBe('');
  });
});

it('marks images that are alone in their block', () => {
  document.body.innerHTML = '<div><img id="a"> </div><p>text <img id="b"></p><p><svg id="c"><g/></svg></p>';
  markSoloImages(document);
  expect([...document.querySelectorAll(`[${SOLO_ATTR}]`)].map((e) => e.id)).toEqual(['a', 'c']);
});
