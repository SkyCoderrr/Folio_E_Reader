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
    const b = (size: number, chars: number) => ({ size, chars, apart: false });
    expect(bodySize([b(40, 60), b(16, 10)], 16)).toEqual({ min: 16, max: 16 });
    expect(bodySize([b(12.8, 60)], 16)).toEqual({ min: 12.8, max: 12.8 });
    expect(bodySize([], 16)).toBeNull();
  });
  it('prose stays at the size the reader chose in a section made mostly of small quotations', () => {
    const quotes = (tag: string) => `<${tag} class="q" ${s({ fontSize: '12.8px' })}><p>${LONG}</p></${tag}>`.repeat(5);
    const prose = `<p class="n">${LONG}</p><p class="n">Short line of dialogue.</p>`;
    const doc = mark(quotes('blockquote') + prose);
    expect([size(q(doc, '.q p')), ...[...doc.querySelectorAll<HTMLElement>('.n')].map(size)]).toEqual(['0.8', null, null]);
    // Quotations without markup of their own cannot be told from prose; the prose does not grow for it.
    const plain = mark(quotes('div') + prose);
    expect([...plain.querySelectorAll<HTMLElement>('.n')].map(size)).toEqual([null, null]);
  });
  it('small prose with a few lists or one large opening paragraph is still the body text', () => {
    const doc = mark(
      `<p id="lead" ${s({ fontSize: '19.2px' })}>${LONG}</p>` + `<p class="b" ${s({ fontSize: '12.8px' })}>${LONG}</p>`.repeat(6) +
        `<ul><li id="li">${LONG}</li></ul>`,
    );
    expect([size(q(doc, '.b')), size(q(doc, '#lead'))]).toEqual([null, '1.2']);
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

it('paint that shows what is behind it is never made solid', () => {
  const doc = mark(
    `<svg id="hollow"><text>label</text><rect ${s({ fill: 'rgba(0, 0, 0, 0)', stroke: 'rgb(0, 0, 0)' })}/></svg>` +
      `<svg id="shade"><text>label</text><rect ${s({ fill: 'rgba(0, 0, 0, 0.3)' })}/></svg>`,
  );
  expect(q(doc, '#hollow').hasAttribute(MARK.art)).toBe(false);
  expect([MARK.fill, MARK.stroke].map((m) => q(doc, '#hollow rect').hasAttribute(m))).toEqual([false, true]);
  expect(q(doc, '#shade rect').hasAttribute(MARK.fill)).toBe(false);
  expect(q(doc, '#shade').getAttribute(MARK.art)).toBe('plate');
});

it('a drawing without dark paint is left alone; dark gradients count', () => {
  const doc = mark(
    `<svg id="white"><path ${s({ fill: 'none', stroke: 'rgb(255, 255, 255)' })}/></svg>` +
      `<svg id="blue"><path ${s({ fill: 'rgb(20, 40, 160)' })}/></svg>` +
      `<svg id="grad"><stop ${s({ stopColor: 'rgb(120, 0, 0)' })}/><rect ${s({ fill: 'url("#g")' })}/></svg>`,
  );
  expect(['white', 'blue', 'grad'].map((id) => q(doc, `#${id}`).getAttribute(MARK.art))).toEqual([null, 'plate', 'plate']);
});

it('elements of an unknown namespace, which have no style object, are skipped', () => {
  const doc = new DOMParser().parseFromString(
    `<html xmlns="http://www.w3.org/1999/xhtml"><head><style/></head><body><s:switch xmlns:s="urn:x" style="color:#000 !important"><s:p ${s({ fontSize: '40px' })}>x</s:p><p id="p" style="color:red !important">${LONG}</p></s:switch></body></html>`,
    'application/xhtml+xml',
  );
  markBookStyle(doc, buildSectionText(doc).nodes, styleOf);
  expect(q(doc, '#p').style.getPropertyPriority('color')).toBe('');
});
