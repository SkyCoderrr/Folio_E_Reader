// @vitest-environment jsdom
/** t24u: nothing but the page colour is painted behind the text (no gutter tabs, no mount flash). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookSource } from '../../book/BookSource';
import { compileStyle } from '../../style/compileStyle';
import { DEFAULT_READING_STYLE } from '../../style/readingStyle';
import { SectionFrame } from '../flow/sectionFrame';
import { PagedFrames } from './pagedFrames';

const book = { sections: [] } as unknown as BookSource;
const hooks = { frame: { onKey: () => {}, onWheel: () => {}, onLink: () => {} }, onSectionReady() {}, onReflow() {}, listen: () => () => {}, onRetry() {} };

describe('PagedFrames backdrop', () => {
  for (const cols of [1, 2] as const) {
    it(`${cols} page(s): the root is the plain page background, no paper/desk layers`, () => {
      const host = document.createElement('div');
      document.body.append(host);
      const css = compileStyle(DEFAULT_READING_STYLE);
      const f = new PagedFrames(host, book, css, 48, () => cols, hooks);
      expect(f.root.style.backgroundColor).not.toBe('');
      expect(f.root.style.backgroundImage === '' || f.root.style.backgroundImage === 'none').toBe(true);
      expect([...f.root.children].map((c) => c.className)).toEqual(['er-paged-clip']);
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
      () => 1,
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
});
