// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { CompiledStyle } from '../../style/types';
import { captureAnchor, hrefPlacement, locatorAttempts, locatorOf, offsetPlacement, type LocatorBridge } from './flowAnchor';
import type { FlowSlots } from './flowSlots';
import type { SectionFrame } from './sectionFrame';
import { buildSectionText, mediaAt } from './sectionText';

const doc = new DOMParser().parseFromString('<body><p>0123456789</p></body>', 'text/html');
const slots = { frameAt: () => ({ text: () => buildSectionText(doc) }) } as unknown as Parameters<typeof locatorOf>[0];
const at = (offset: number) => {
  const range = doc.createRange();
  range.setStart(doc.querySelector('p')!.firstChild!, offset);
  return { index: 1, range, viewportY: 0, fraction: 0 };
};
const sizes = [100, 400, 500]; // bytes: a different basis than the chars below
const chars = [10, 10, 80];
const bridge = (known: boolean): LocatorBridge => ({ sectionChars: () => (known ? chars : null) });

it('progress has one basis: the section chars once known, the sizes before', () => {
  expect(locatorOf(slots, at(5), sizes, bridge(true), false).progress).toBeCloseTo(15 / 100);
  expect(locatorOf(slots, at(5), sizes, bridge(false), false).progress).toBeCloseTo((100 + 200) / 1000);
});

it('N1: progress is exactly 1 when the view is at the end of the book', () => {
  const loc = locatorOf(slots, at(5), sizes, bridge(true), true);
  expect(loc.progress).toBe(1);
  expect(loc.charOffset).toBe(5); // the position itself is unchanged
});

it('without a live range the offset is estimated in chars and restored by position', () => {
  const loc = locatorOf(slots, { index: 2, range: null, viewportY: 0, fraction: 0.5 }, sizes, bridge(true), false);
  expect(loc).toMatchObject({ sectionIndex: 2, charOffset: 40, cfi: null, snippet: '' });
  expect(loc.progress).toBeCloseTo((20 + 40) / 100);
  const unknown = locatorOf(slots, { index: 2, range: null, viewportY: 0, fraction: 0.5 }, sizes, bridge(false), false);
  expect(unknown.charOffset).toBe(0);
  // No text evidence at all: the first restore attempt is the book position, not section 2's start.
  const [first] = locatorAttempts(unknown, sizes, bridge(false));
  expect(first!()![0]).toBe(2);
});

describe('where a target is placed', () => {
  // Document positions by id (jsdom has no layout).
  const layout = (html: string, tops: Record<string, [top: number, height: number]>) => {
    const d = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    const box = (el: Element | null) => {
      const [top, height] = tops[el?.closest('[id]')?.id ?? ''] ?? [0, 0];
      return { top, height, bottom: top + height, left: 0, right: 100, width: 100 } as DOMRect;
    };
    for (const el of d.querySelectorAll('*')) el.getBoundingClientRect = () => box(el);
    d.createRange = () => {
      const r = Document.prototype.createRange.call(d);
      r.getClientRects = () => (r.startContainer.nodeType === 3 ? [box(r.startContainer.parentElement)] : []) as unknown as DOMRectList;
      r.getBoundingClientRect = () => box(r.startContainer.parentElement);
      return r;
    };
    const text = buildSectionText(d);
    return { d, text, frame: { doc: d, text: () => text } as unknown as SectionFrame };
  };
  const to = { contentTop: 1000, startY: 960, lead: 0 };
  const html = '<h2 id="h">Title</h2><p id="a">First words</p><div><img id="i1"></div><div><img id="i2"></div><p id="b">After picture</p>';
  const tops: Record<string, [number, number]> = { h: [25, 50], a: [100, 35], i1: [140, 700], i2: [840, 700], b: [1550, 35] };

  it('the first character of a chapter stands for the chapter start, margins included', () => {
    const { frame } = layout(html, tops);
    expect(offsetPlacement(0, '')(frame, to)!.y).toBe(960);
    expect(offsetPlacement(5, '')(frame, to)!.y).toBe(1100);
  });
  it('a character right after a picture brings the picture along', () => {
    const { frame, text } = layout(html, tops);
    expect(offsetPlacement(text.starts[2]!, '')(frame, to)!.y).toBe(1140);
    const { frame: opening } = layout('<img id="i1"><h2 id="h">Title</h2>', { i1: [0, 700], h: [725, 50] });
    expect(offsetPlacement(0, '')(opening, to)!.y).toBe(960);
  });
  it('a jump stays clear of the top bar and reports the target itself as the position', () => {
    const { frame, text } = layout(html, tops);
    const p = hrefPlacement({ index: 1, anchor: (d) => d.getElementById('b') })(frame, { ...to, lead: 40 })!;
    expect(p.y).toBe(1000 + 1550 - 40);
    expect(p.range!.startContainer).toBe(text.nodes[2]);
  });
  it('the picture on screen is the position, not the text far below it', () => {
    const { d, frame } = layout(html, tops);
    const view = {
      layout: { count: 1, indexAt: () => 0, contentTop: () => 0, contentHeight: () => 2000 },
      scroller: { scrollTop: 870 },
      frameAt: () => frame,
    } as unknown as FlowSlots;
    const a = captureAnchor(view, { lineHeightPx: 35 } as CompiledStyle);
    expect(mediaAt(a.range!)).toBe(d.getElementById('i2'));
    expect(a.viewportY).toBe(-30);
    // A locator made from it (by CFI) shows that same picture again.
    const bridgeTo: LocatorBridge = { parseCfi: () => ({ sectionIndex: 0, toRange: () => a.range }) };
    const saved = { ...locatorOf(view, a, [1], undefined, false), cfi: 'x' };
    expect(locatorAttempts(saved, [1], bridgeTo)[0]!()![1](frame, to)!.y).toBe(1840);
  });
});
