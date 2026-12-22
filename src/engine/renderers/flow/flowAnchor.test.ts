// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Locator } from '@contract/types';
import type { CompiledStyle } from '../../style/types';
import { captureAnchor, hrefPlacement, isBookEnd, locatorAttempts, locatorOf, offsetPlacement, withoutFalseEnd, type LocatorBridge } from './flowAnchor';
import { PICTURE_CHARS } from './flowMath';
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

describe('a book that closes with pictures', () => {
  const text: LocatorBridge = { sectionChars: () => [10_000, 0, 0, 0], cfiFromRange: (i) => `cfi:${i}` };
  const page = new DOMParser().parseFromString('<body>\n  <img>\n</body>', 'text/html');
  const view = { frameAt: () => ({ text: () => buildSectionText(page) }) } as unknown as Parameters<typeof locatorOf>[0];
  const picture = (index: number, atEnd = false) => {
    const range = page.createRange();
    range.setStartBefore(page.querySelector('img')!);
    return locatorOf(view, { index, range, viewportY: 0, fraction: 0 }, [1, 1, 1, 1], text, atEnd);
  };

  it('only its last screen is the end; each picture before it has a place of its own', () => {
    const all = [1, 2, 3].map((i) => picture(i).progress);
    expect(all[0]).toBeLessThan(0.995); // from there on a book counts as finished
    expect(new Set(all).size).toBe(3);
    expect(Math.max(...all)).toBeLessThan(1);
    expect(picture(3, true)).toMatchObject({ progress: 1, cfi: null });
    expect(isBookEnd(picture(3, true))).toBe(true);
    // The progress bar reaches them as well.
    expect(locatorAttempts({ ...picture(2), cfi: null, charOffset: 0 }, [1, 1, 1, 1], text)[0]!()![0]).toBe(2);
  });

  it('a picture that an older version saved at 100% is that picture; an end with text is the end', () => {
    const old = { ...picture(1), progress: 1 };
    expect(isBookEnd(old)).toBe(false);
    expect(withoutFalseEnd(old)).toEqual({ ...old, progress: 1 - Number.EPSILON });
    const last = { ...old, snippet: 'the last lines' };
    expect(isBookEnd(last)).toBe(true);
    expect(withoutFalseEnd(last)).toBe(last);
  });

  it('text read to its last character is not the end while something follows on the page', () => {
    const loc = locatorOf(slots, { ...at(10), index: 0 }, [10], { sectionChars: () => [10] }, false);
    expect(loc.progress).toBeLessThan(1);
  });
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

it('a chapter that could not be displayed is found again, not the one whose progress it shares', () => {
  const goesTo = (...[loc, b]: [Locator, LocatorBridge]) => locatorAttempts(loc, sizes, b).map((a) => a()).find((a) => a)!;
  // Measured, it is empty: its place in the book is also the start of the next chapter.
  const empty: LocatorBridge = { sectionChars: () => [10, 0, 80] };
  const failed = locatorOf(slots, { index: 1, range: null, viewportY: 0, fraction: 0 }, sizes, empty, false);
  expect(failed).toMatchObject({ sectionIndex: 1, charOffset: 0, cfi: null, snippet: '' });
  // Switching the layout, and opening the book again before it has been measured (file sizes).
  for (const b of [empty, bridge(false)]) expect(goesTo(failed, b)[0]).toBe(1);
  // A fraction of the book names the section that holds it, and how far into it.
  const f = { doc, text: () => buildSectionText(doc) } as unknown as SectionFrame;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList; // jsdom has no layout
  // (The empty chapter counts as a page: sectionWeights.)
  const half = { ...failed, sectionIndex: 2, progress: (10 + PICTURE_CHARS + 35) / (10 + PICTURE_CHARS + 80) };
  const [index, place] = goesTo(half, empty);
  expect([index, place(f, 0)!.range!.startOffset]).toEqual([2, 4]);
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
  const opening = '<img id="i1"><h2 id="h">Title</h2><p id="a">Text</p>';
  const openingTops: Record<string, [number, number]> = { i1: [0, 700], h: [725, 50], a: [800, 35] };
  const byId = (id: string) => hrefPlacement({ index: 1, anchor: (d) => d.getElementById(id) });

  it('text that was at the top comes back to the top, also right below a picture', () => {
    const { frame, text } = layout(html, tops);
    expect(offsetPlacement(text.starts[2]!, 'After picture')(frame, to)!.y).toBe(2550);
    expect(offsetPlacement(0, 'Title')(layout(opening, openingTops).frame, to)!.y).toBe(1725);
  });
  it('the start of a chapter that opens with a picture is the picture', () => {
    const { d, frame } = layout(opening, openingTops);
    // No text evidence (progress, an entry without a fragment): the chapter start.
    for (const place of [offsetPlacement(0, ''), hrefPlacement({ index: 1, anchor: () => null } as never), byId('i1')]) {
      const p = place(frame, to)!;
      expect([p.y, mediaAt(p.range!)]).toEqual([960, d.getElementById('i1')]);
    }
  });
  it('even a small ornament above the title is, so that the margins come back with it', () => {
    const { d, frame } = layout(opening, { i1: [0, 20], h: [25, 50], a: [100, 35] });
    const view = {
      layout: { count: 1, indexAt: () => 0, contentTop: () => 40, contentHeight: () => 2000 },
      scroller: { scrollTop: 0 },
      frameAt: () => frame,
    } as unknown as FlowSlots;
    expect(mediaAt(captureAnchor(view, { lineHeightPx: 35 } as CompiledStyle).range!)).toBe(d.getElementById('i1'));
  });
  it('an entry goes to its own picture or heading, not to the pictures before it', () => {
    const { d, frame } = layout(html + '<p id="end">Printed at the press.</p>', { ...tops, end: [1600, 35] });
    const second = byId('i2')(frame, { ...to, lead: 40 })!;
    expect([second.y, mediaAt(second.range!)]).toEqual([1800, d.getElementById('i2')]);
    const plates = layout('<div id="f1"><img id="i1"></div><div id="f2"><img id="i2"></div><p id="b">Printed.</p>', { f1: [0, 700], i1: [0, 700], f2: [700, 700], i2: [700, 700], b: [1400, 35] });
    const p = byId('f2')(plates.frame, to)!;
    expect([p.y, mediaAt(p.range!)]).toEqual([1700, plates.d.getElementById('i2')]);
    const title = layout(opening, openingTops);
    const h = byId('h')(title.frame, to)!;
    expect([h.y, h.range!.startContainer]).toEqual([1725, title.text.nodes[0]]);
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
  it('what is left of a picture at the top is not: the text below it is, or the next picture', () => {
    const { d, text, frame } = layout(html, tops);
    const at = (scrollTop: number) => captureAnchor({
      layout: { count: 1, indexAt: () => 0, contentTop: () => 0, contentHeight: () => 2000 },
      scroller: { scrollTop },
      frameAt: () => frame,
    } as unknown as FlowSlots, { lineHeightPx: 35 } as CompiledStyle).range!;
    expect(at(1480).startContainer).toBe(text.nodes[2]); // 60 px of the second picture, then text
    expect(mediaAt(at(800))).toBe(d.getElementById('i2')); // 40 px of the first, then the second
    expect(mediaAt(at(1100))).toBe(d.getElementById('i2')); // most of the second
  });
});
