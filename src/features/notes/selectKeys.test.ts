// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSectionText } from '../../engine/renderers/flow/sectionText';
import { selectWithKeys, wordsOf, type KeySection } from './selectKeys';

const parsed = (body: string) =>
  new DOMParser().parseFromString(`<html><body>${body}</body></html>`, 'text/html');
const words = (body: string) => {
  const doc = parsed(body);
  const text = buildSectionText(doc);
  return wordsOf(doc, text).map(({ start, end }) => doc.body.textContent!.slice(start, end));
};

it('finds the words, without what is not on the reading line', () => {
  expect(words('<p>One, two.</p><p>Three<a href="#n" role="doc-noteref">1</a></p>')).toEqual([
    'One',
    'two',
    'Three',
  ]);
  expect(words('<p><ruby>漢<rt>かん</rt></ruby>字は難しい</p>').join('')).toContain('難しい');
  expect(words('<p>悟空聞說</p>').join('')).toBe('悟空聞說');
});

/** Each character is 10 px wide, each paragraph a line of 20 px; the page shows four lines. */
let surface: HTMLElement;
let sections: KeySection[];
let stop: () => void;
const taken = vi.fn(() => false);
const onChange = vi.fn();
function mount(index: number, body: string, top: number, page = surface) {
  const iframe = page.appendChild(document.createElement('iframe'));
  const doc = iframe.contentDocument!;
  doc.body.innerHTML = body;
  doc.defaultView!.focus = () => undefined;
  iframe.getBoundingClientRect = () => ({ left: 0, top }) as DOMRect;
  const { prototype } = (doc.defaultView as unknown as { Range: typeof Range }).Range;
  prototype.getClientRects = function (this: Range) {
    const line = [...doc.querySelectorAll('p')].indexOf(this.startContainer.parentElement as never);
    const left = this.startOffset * 10;
    const right = this.endOffset * 10;
    const box = { left, right, top: line * 20, bottom: line * 20 + 20 };
    return [{ ...box, width: right - left, height: 20 }] as unknown as DOMRectList;
  };
  sections.push({ index, doc, iframe, text: buildSectionText(doc) });
}
const press = (key: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', {
    key,
    code: key,
    bubbles: true,
    cancelable: true,
    ...more,
  });
  surface.dispatchEvent(e);
  return e.defaultPrevented;
};
const selected = () => sections.map(({ doc }) => doc.getSelection()!.toString()).filter(Boolean);

describe('selecting with the keyboard', () => {
  beforeEach(() => {
    surface = document.body.appendChild(document.createElement('div'));
    surface.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 80 }) as DOMRect;
    sections = [];
    taken.mockReturnValue(false);
    onChange.mockClear();
    mount(0, '<p>cut off above</p><p>Alice was very</p><p>tired of sitting</p>', -20);
    mount(1, '<p>by her sister</p><p>on the bank</p>', 40);
    stop = selectWithKeys(surface, {
      sections: () => sections,
      start: () => ({ sectionIndex: 0, charOffset: 0 }),
      taken,
      onChange,
    });
  });
  afterEach(() => {
    stop();
    surface.remove();
  });
  it('begins with the first word that can be seen', () => {
    expect(press('ArrowRight')).toBe(false); // turns the page
    expect(press('ArrowRight', { shiftKey: true })).toBe(true);
    expect(selected()).toEqual(['Alice']);
    expect(onChange).toHaveBeenCalledOnce();
  });
  it('Ctrl+A selects the chapter, without a click in it first', () => {
    expect(press('a', { code: 'KeyA', ctrlKey: true })).toBe(true);
    expect(selected()).toEqual(['cut off aboveAlice was verytired of sitting']);
  });
  it('goes from word to word and from line to line, also into the next section', () => {
    press('ArrowDown', { shiftKey: true });
    const steps: [string, string][] = [
      ['ArrowRight', 'was'],
      ['ArrowRight', 'very'],
      ['ArrowDown', 'sitting'],
      ['ArrowDown', 'sister'],
      ['ArrowDown', 'bank'],
      ['ArrowDown', 'bank'], // the end of the page
      ['ArrowRight', 'bank'],
      ['ArrowUp', 'sister'],
      ['ArrowLeft', 'her'],
      ['ArrowUp', 'tired'],
      ['ArrowUp', 'Alice'],
      ['ArrowUp', 'Alice'], // the line above is cut off
    ];
    for (const [key, word] of steps) {
      expect(press(key), key).toBe(true);
      expect(selected()).toEqual([word]);
    }
  });
  it('makes it longer from outside the page too, and moves on from the end it goes to', () => {
    press('ArrowRight', { shiftKey: true });
    const s = sections[0]!.doc.getSelection()!;
    const line = sections[0]!.doc.querySelectorAll('p')[1]!.firstChild!;
    s.modify = vi.fn(() => s.setBaseAndExtent(line, 0, line, 9));
    expect(press('ArrowRight', { shiftKey: true, ctrlKey: true })).toBe(true);
    expect(s.modify).toHaveBeenCalledWith('extend', 'forward', 'word');
    expect(selected()).toEqual(['Alice was']);
    press('ArrowRight');
    expect(selected()).toEqual(['very']);
  });
  it('stays on the page where the next column is only cut off beside it', () => {
    const page = document.createElement('div');
    surface.replaceChildren(page);
    page.getBoundingClientRect = () => ({ left: 0, top: 0, right: 115, bottom: 80 }) as DOMRect;
    sections = [];
    mount(0, '<p>cut off above</p><p>Alice was very</p>', -20, page);
    press('ArrowRight', { shiftKey: true });
    press('ArrowRight');
    expect(selected()).toEqual(['was']);
    press('ArrowRight'); // its middle is past the edge
    expect(selected()).toEqual(['was']);
  });
  it('leaves Escape to the reader; once it is dropped, the arrows are the reader’s again', () => {
    press('ArrowRight', { shiftKey: true });
    expect(press('Escape')).toBe(false);
    for (const { doc } of sections) doc.getSelection()!.removeAllRanges();
    expect(press('ArrowDown')).toBe(false);
  });
  it('leaves the arrows alone where the mouse selected, and keys that have another job', () => {
    const line = sections[0]!.doc.querySelectorAll('p')[1]!.firstChild!;
    sections[0]!.doc.getSelection()!.setBaseAndExtent(line, 0, line, 5);
    expect(press('ArrowRight')).toBe(false);
    expect(press('Escape')).toBe(false);
    sections[0]!.doc.getSelection()!.removeAllRanges();
    taken.mockReturnValue(true);
    expect(press('ArrowRight', { shiftKey: true })).toBe(false);
    expect(taken).toHaveBeenCalledWith('Shift+ArrowRight');
  });
});
