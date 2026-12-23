// @vitest-environment jsdom
/** t24u: nothing but the page colour is painted behind the text (no gutter tabs, no mount flash). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookSource } from '../../book/BookSource';
import { compileStyle } from '../../style/compileStyle';
import { DEFAULT_READING_STYLE } from '../../style/readingStyle';
import { SectionFrame } from '../flow/sectionFrame';
import { PagedFrames } from './pagedFrames';
import { placeholderCss } from './placeholderFrame';

const book = { sections: [] } as unknown as BookSource;
const rules = (cols: 1 | 2) => ({ cols: () => cols, room: (y: number) => ({ top: y, bottom: y }) });
const hooks = { frame: { onKey: () => {}, onWheel: () => {} }, onSectionReady() {}, onReflow() {}, onReplace() {}, listen: () => () => {}, onRetry() {} };

describe('PagedFrames backdrop', () => {
  for (const cols of [1, 2] as const) {
    it(`${cols} page(s): the root is the plain page background, no paper/desk layers`, () => {
      const host = document.createElement('div');
      document.body.append(host);
      const css = compileStyle(DEFAULT_READING_STYLE);
      const f = new PagedFrames(host, book, css, 48, rules(cols), hooks);
      expect(f.root.style.backgroundColor).not.toBe('');
      expect(f.root.style.backgroundImage === '' || f.root.style.backgroundImage === 'none').toBe(true);
      expect([...f.root.children].map((c) => c.className)).toEqual(['er-paged-clip']);
      // A box that the browser can scroll is moved by a selection that goes past the page.
      expect([f.root.style.overflow, f.clip.style.overflow]).toEqual(['clip', 'clip']);
      f.destroy();
      host.remove();
    });
  }
});

describe('a section that fails to load (renderer-paged-1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('gets a one-page placeholder in the strip; a retry loads the section itself', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:placeholder', revokeObjectURL: () => {} });
    Range.prototype.getBoundingClientRect ??= () => ({ width: 0, height: 0, right: 0 }) as DOMRect;
    // jsdom loads no blob documents: hand each frame its document.
    vi.spyOn(SectionFrame.prototype, 'load').mockImplementation(async function (this: SectionFrame, url: string) {
      this.doc = document.implementation.createHTMLDocument(url);
      this.doc.body.innerHTML = url === 'blob:placeholder' ? '<button data-er-retry="">Try again</button>' : '<p>text</p>';
      return this.doc;
    });
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('missing')).mockResolvedValue('blob:real');
    const onRetry = vi.fn();
    const ready: number[] = [];
    const host = document.createElement('div');
    document.body.append(host);
    const f = new PagedFrames(
      host,
      { sections: [{ id: 's', size: 1, load, unload() {} }] } as unknown as BookSource,
      compileStyle(DEFAULT_READING_STYLE),
      48,
      rules(1),
      { ...hooks, onSectionReady: (s: SectionFrame) => void ready.push(s.index), onRetry },
    );
    const frame = await f.ensureMounted(0);
    expect(f.isPlaceholder(0)).toBe(true);
    expect(f.block(0)).toMatchObject({ first: 0, last: 0, end: 1 });
    expect(frame!.text()!.total).toBe(0); // the message is not text of the book
    expect(ready).toEqual([0]);
    frame!.doc!.querySelector('button')!.click();
    expect(onRetry).toHaveBeenCalledWith(0);
    await f.ensureMounted(0); // paging back to it does not reload it
    expect(load).toHaveBeenCalledTimes(1);
    const real = await f.ensureMounted(0, true);
    expect(f.isPlaceholder(0)).toBe(false);
    expect(real!.text()!.total).toBe(4);
    expect(host.querySelectorAll('iframe')).toHaveLength(1);
    f.destroy();
  });

  it('text selected on a page shown is told from text on another page', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    Range.prototype.getBoundingClientRect ??= () => ({ width: 0, height: 0, right: 0 }) as DOMRect;
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = '<p>some text</p>';
    vi.spyOn(SectionFrame.prototype, 'load').mockImplementation(async function (this: SectionFrame) {
      return (this.doc = doc);
    });
    const f = new PagedFrames(
      document.createElement('div'),
      { sections: [{ id: 's', size: 1, load: async () => 'blob:s', unload() {} }] } as unknown as BookSource,
      compileStyle(DEFAULT_READING_STYLE), 48, rules(1), hooks,
    );
    const { iframe } = (await f.ensureMounted(0))!;
    f.clip.getBoundingClientRect = () => ({ left: 300, right: 1000 }) as DOMRect;
    let left = 300;
    iframe.getBoundingClientRect = () => ({ left }) as DOMRect;
    const range = { getClientRects: () => [{ left: 20, right: 90, width: 70 }] };
    let text = 'some';
    doc.getSelection = () => ({ isCollapsed: false, toString: () => text, getRangeAt: () => range, removeAllRanges: () => (text = '') }) as never;
    expect(f.showsSelection()).toBe(true);
    left -= 748; // the page was turned
    expect(f.showsSelection()).toBe(false);
    left += 748;
    f.clearSelection();
    expect(f.showsSelection()).toBe(false);
    f.destroy();
  });

  it('has the readable notice colours from the start and after a change of theme', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:placeholder', revokeObjectURL: () => {} });
    const applied = vi.spyOn(SectionFrame.prototype, 'applyCss');
    // Applies the style as the real one does, to a document jsdom cannot load.
    vi.spyOn(SectionFrame.prototype, 'load').mockImplementation(async function (this: SectionFrame, url, _width, baseCss, styleCss) {
      this.doc = document.implementation.createHTMLDocument(url);
      this.applyCss(baseCss, styleCss);
      return this.doc;
    });
    const unreadable = (background: string, text: string) =>
      compileStyle({ ...DEFAULT_READING_STYLE, colors: { ...DEFAULT_READING_STYLE.colors, background, text } });
    const first = unreadable('#FFFFFF', '#FFFF00');
    const host = document.createElement('div');
    const load = vi.fn<() => Promise<string>>().mockRejectedValue(new Error('missing'));
    const f = new PagedFrames(host, { sections: [{ id: 's', size: 1, load, unload() {} }] } as unknown as BookSource, first, 48, rules(1), hooks);
    await f.ensureMounted(0);
    expect(f.isPlaceholder(0)).toBe(true);
    expect(applied.mock.lastCall![1]).toBe(placeholderCss(first)); // the last style is the one that shows
    const second = unreadable('#808080', '#7A7A7A');
    f.applyStyle(second, 48);
    expect(applied.mock.lastCall![1]).toBe(placeholderCss(second));
    f.destroy();
  });

  it('stays, and says that it is loading, until the section is there; a failed retry gives it back', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:placeholder', revokeObjectURL: () => {} });
    Range.prototype.getBoundingClientRect ??= () => ({ width: 0, height: 0, right: 0 }) as DOMRect;
    vi.spyOn(SectionFrame.prototype, 'load').mockImplementation(async function (this: SectionFrame, url: string) {
      this.doc = document.implementation.createHTMLDocument(url);
      this.doc.body.innerHTML = url === 'blob:placeholder' ? '<button data-er-retry="">Try again</button>' : '<p>text</p>';
      return this.doc;
    });
    let settle!: { ok(url: string): void; fail(e: Error): void };
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('missing'))
      .mockImplementation(() => new Promise((ok, fail) => (settle = { ok, fail })));
    const unload = vi.fn();
    const onReplace = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const section = { id: 's', size: 1, load, unload };
    const f = new PagedFrames(host, { sections: [section] } as unknown as BookSource, compileStyle(DEFAULT_READING_STYLE), 48, rules(1), { ...hooks, onReplace });
    const page = (await f.ensureMounted(0))!;
    f.place(0, 0);
    const button = page.doc!.querySelector('button')!;

    let retry = f.ensureMounted(0, true);
    expect(f.frameAt(0)).toBe(page);
    expect(page.iframe.style.visibility).toBe('visible');
    expect([button.disabled, button.textContent]).toEqual([true, 'Loading…']);
    void f.ensureMounted(0, true); // a second press does not load it twice
    expect(load).toHaveBeenCalledTimes(2);
    settle.fail(new Error('still missing'));
    expect(await retry).toBe(page);
    expect([button.disabled, button.textContent]).toEqual([false, 'Try again']);
    expect(host.querySelectorAll('iframe')).toHaveLength(1);
    expect(onReplace).not.toHaveBeenCalled();

    retry = f.ensureMounted(0, true);
    settle.ok('blob:real');
    const real = await retry;
    expect(onReplace).toHaveBeenCalledTimes(1);
    expect(f.frameAt(0)).toBe(real);
    expect(real!.iframe.style.visibility).toBe('visible'); // still placed, without a jump
    expect(host.querySelectorAll('iframe')).toHaveLength(1);
    f.destroy();
    expect(unload).toHaveBeenCalledTimes(1);
  });

  it('a section that arrives after its placeholder was left behind is dropped', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:placeholder', revokeObjectURL: () => {} });
    vi.spyOn(SectionFrame.prototype, 'load').mockImplementation(async function (this: SectionFrame, url: string) {
      return (this.doc = document.implementation.createHTMLDocument(url));
    });
    let arrive!: (url: string) => void;
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('missing'))
      .mockImplementation(() => new Promise((ok) => (arrive = ok)));
    const unload = vi.fn();
    const host = document.createElement('div');
    const f = new PagedFrames(host, { sections: [{ id: 's', size: 1, load, unload }] } as unknown as BookSource, compileStyle(DEFAULT_READING_STYLE), 48, rules(1), hooks);
    await f.ensureMounted(0);
    const retry = f.ensureMounted(0, true);
    f.reconcile([], new Set());
    expect(host.querySelectorAll('iframe')).toHaveLength(0);
    arrive('blob:real');
    expect(await retry).toBeNull();
    expect(unload).toHaveBeenCalledTimes(1); // what was loaded is given back
    f.destroy();
  });
});
