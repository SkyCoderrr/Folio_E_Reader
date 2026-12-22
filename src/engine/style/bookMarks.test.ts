// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { bodySize, MARK, markBookStyle } from './bookMarks';
import { buildSectionText } from '../renderers/flow/sectionText';

/** Computed style from `data-s` (jsdom does not compute lengths): inherited like the real thing. */
const INHERITED = ['fontSize', 'textAlign', 'direction', 'fill', 'stroke'];
function styleOf(el: Element): CSSStyleDeclaration {
  const out: Record<string, string> = { fontSize: '16px', textAlign: 'start', direction: 'ltr', verticalAlign: 'baseline', fill: 'rgb(0, 0, 0)', stroke: 'none' };
  const chain: Element[] = [];
  for (let e: Element | null = el; e; e = e.parentElement) chain.unshift(e);
  for (const e of chain)
    for (const [k, v] of Object.entries(JSON.parse(e.getAttribute('data-s') ?? '{}') as Record<string, string>))
      if (e === el || INHERITED.includes(k)) out[k] = v;
  return out as unknown as CSSStyleDeclaration;
}
const s = (style: Record<string, string>) => `data-s='${JSON.stringify(style)}'`;
const LONG = 'body text '.repeat(40);
function mark(body: string): Document {
  const doc = new DOMParser().parseFromString(`<html><head><style></style></head><body>${body}</body></html>`, 'text/html');
  markBookStyle(doc, buildSectionText(doc).nodes, styleOf);
  return doc;
}
const q = (doc: Document, sel: string) => doc.querySelector<HTMLElement>(sel)!;

describe('publisher alignment', () => {
  it('marks centred and right-aligned paragraphs, own or inherited, and leaves prose to the reader', () => {
    const doc = mark(
      `<p id="c" ${s({ textAlign: 'center' })}>* * *</p><div ${s({ textAlign: '-webkit-center' })}><p id="i">x</p></div>` +
        `<p id="r" ${s({ textAlign: 'right' })}>x</p><p id="p">x</p><p id="l" ${s({ textAlign: 'left' })}>x</p>` +
        `<p id="rtl" ${s({ textAlign: 'right', direction: 'rtl' })}>x</p>`,
    );
    const got = ['c', 'i', 'r', 'p', 'l', 'rtl'].map((id) => q(doc, `#${id}`).getAttribute(MARK.align));
    expect(got).toEqual(['center', 'center', 'right', null, null, null]);
  });
});

describe('relative sizes', () => {
  const size = (el: HTMLElement) => (el.hasAttribute(MARK.size) ? el.style.getPropertyValue('--er-size') : null);

  it('keeps the ratio of captions and large lines to the body text', () => {
    const doc = mark(`<p id="b">${LONG}</p><p id="s" ${s({ fontSize: '12px' })}>caption</p><p id="t" ${s({ fontSize: '32px' })}>Title</p>`);
    expect([size(q(doc, '#b')), size(q(doc, '#s')), size(q(doc, '#t'))]).toEqual([null, '0.75', '2']);
  });
  it('a book that sets all its text small or in px still reads at the size the reader chose', () => {
    const doc = mark(`<div ${s({ fontSize: '12.8px' })}><p id="b">${LONG}</p><p id="s" ${s({ fontSize: '10.24px' })}>note</p></div>`);
    expect(size(q(doc, '#b'))).toBeNull();
    expect(size(q(doc, '#s'))).toBe('0.8');
  });
  it('is never tiny or huge', () => {
    const doc = mark(`<p>${LONG}</p><p id="s" ${s({ fontSize: '4px' })}>x</p><p id="h" ${s({ fontSize: '160px' })}>x</p>`);
    expect([size(q(doc, '#s')), size(q(doc, '#h'))]).toEqual(['0.7', '3']);
  });
  it('measures a title page against its ordinary lines, not against its longest one', () => {
    expect(bodySize([{ size: 40, chars: 60 }, { size: 16, chars: 10 }], 16)).toBe(16);
    expect(bodySize([{ size: 12.8, chars: 60 }], 16)).toBe(12.8);
    expect(bodySize([], 16)).toBe(0);
  });
});

it('marks a drop cap and a raised note mark, but not large or small running text', () => {
  const doc = mark(
    `<p>${LONG}</p><p><span id="cap" ${s({ fontSize: '40px' })}>T</span>he rest ${LONG}` +
      `<span id="ref" ${s({ fontSize: '11px', verticalAlign: 'super' })}><a>12</a></span></p>` +
      `<p><span id="line" ${s({ fontSize: '40px' })}>A whole large line</span></p>`,
  );
  expect(q(doc, '#cap').hasAttribute(MARK.cap)).toBe(true);
  expect(q(doc, '#ref').hasAttribute(MARK.raised)).toBe(true);
  expect(q(doc, '#line').hasAttribute(MARK.cap)).toBe(false);
});

it('takes the priority off inline colours, which no stylesheet can beat', () => {
  const doc = mark('<p id="p" style="color: red !important; margin-left: 2em !important">x</p>');
  const p = q(doc, '#p');
  expect([p.style.color, p.style.getPropertyPriority('color'), p.style.getPropertyPriority('margin-left')]).toEqual(['red', '', 'important']);
});

it('an all-black drawing follows the text colour; one with colours gets a plate; a cover is left alone', () => {
  const doc = mark(
    `<svg id="ink"><circle ${s({ fill: 'none', stroke: 'rgb(0, 0, 0)' })}/><text>t</text></svg>` +
      `<svg id="col"><rect ${s({ fill: 'rgb(200, 220, 240)' })}/><text>t</text></svg><svg id="cover"><image/></svg>`,
  );
  const circle = q(doc, '#ink circle');
  expect([circle.hasAttribute(MARK.fill), circle.hasAttribute(MARK.stroke)]).toEqual([false, true]);
  expect(q(doc, '#ink text').hasAttribute(MARK.fill)).toBe(true);
  expect(q(doc, '#col').getAttribute(MARK.art)).toBe('plate');
  expect(q(doc, '#col text').hasAttribute(MARK.fill)).toBe(false);
  expect(q(doc, '#cover').hasAttribute(MARK.art)).toBe(false);
});
