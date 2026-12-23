// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { overlays } from '../../state/overlayStore';
import { FocusHomeContext } from '../../ui/focusHome';
import { ExternalLinkDialog } from './ExternalLinkDialog';
import { outsideUrl, parseExternalUrl } from './externalUrl';
import { FootnotePopover } from './FootnotePopover';
import type { Footnote } from './footnotes';
import { ImageViewer } from './ImageViewer';
import { tooHigh } from './menuRoom';
import { ReaderContextMenu } from './ReaderContextMenu';
import { imageAt, type ReaderContext } from './readerContext';
import { readerMenuItems } from './readerMenu';
import { clampView, fitScale, zoomAt } from './zoomMath';

let root: Root;
let home: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal(
    'DOMRect',
    globalThis.DOMRect ??
      class {
        constructor(
          public x = 0,
          public y = 0,
          public width = 0,
          public height = 0,
        ) {}
      },
  );
  const box = document.createElement('div');
  home = document.createElement('div');
  home.tabIndex = -1;
  // A chapter that failed to load, perhaps off screen, has a button in the text.
  home.append(document.createElement('button'));
  document.body.append(box, home);
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => new Promise((r) => setTimeout(r, 250)));
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  overlays.reset();
  vi.unstubAllGlobals();
});
const wait = (ms = 50) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const show = async (ui: ReactNode) => {
  await act(async () => root.render(ui));
  await wait();
};
const key = (k: string) =>
  act(
    async () =>
      void document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true }),
      ),
  );
const button = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('button, [role=menuitem]')].find((b) =>
    (b.getAttribute('aria-label') ?? b.textContent)?.startsWith(name),
  )!;
/** A press on the text, as ReaderChrome reports it: whether anything was closed. */
const bookPress = () => {
  let used: unknown;
  act(() => void (used = overlays.press({ button: 0, shiftKey: false, touch: false, x: 0, y: 0, consumed: false })));
  return used !== false;
};

describe('parseExternalUrl', () => {
  it.each([
    ['https://example.com/a?b#c', 'web', 'example.com'],
    [' HTTP://Example.com:8080 ', 'web', 'example.com:8080'],
    ['https://аpple.com', 'web', 'xn--pple-43d.com'], // Cyrillic а
    ['mailto:a%40b.org?subject=x', 'mail', 'a@b.org'],
    ['mailto:nobody', 'blocked', ''],
    ['mailto:a@b.org?attach=c:/x', 'blocked', ''],
    ['javascript:alert(1)', 'blocked', ''],
    ['file:///C:/x', 'blocked', ''],
    ['https:example.com', 'blocked', ''],
    ['https://user:pw@example.com', 'blocked', ''],
    ['https://example.com\\@evil.org', 'blocked', ''],
    [`https://example.com/${'a'.repeat(2048)}`, 'blocked', ''],
    ['ms-settings:', 'blocked', ''],
    ['www.example.com', 'missing', ''],
    ['gone.xhtml#a', 'missing', ''],
  ])('%s -> %s %s', (raw, kind, destination) =>
    expect(parseExternalUrl(raw)).toMatchObject({ kind, destination }),
  );
});

describe('ExternalLinkDialog', () => {
  const url = 'https://example.com/path?q=1';
  it('shows the full address, opens it only on request, then closes', async () => {
    const onOpen = vi.fn(async () => undefined);
    const onClose = vi.fn();
    await show(<ExternalLinkDialog url={url} onOpen={onOpen} onClose={onClose} />);
    expect(document.querySelector('[role=dialog]')!.textContent).toContain(url);
    expect(onOpen).not.toHaveBeenCalled();
    await act(async () => button('Open in browser').click());
    expect(onOpen).toHaveBeenCalledWith(url);
    expect(onClose).toHaveBeenCalledOnce();
  });
  it('stays open and says so when Windows refuses', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const onClose = vi.fn();
    await show(
      <ExternalLinkDialog
        url={url}
        onOpen={() => Promise.reject(new Error('x'))}
        onClose={onClose}
      />,
    );
    await act(async () => button('Open in browser').click());
    expect(document.querySelector('[role=status]')!.textContent).toContain(
      'Windows could not open this link',
    );
    expect(onClose).not.toHaveBeenCalled();
  });
  it('offers only copying for other kinds of address', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator), { clipboard: { writeText } }),
    );
    await show(
      <ExternalLinkDialog url="file:///C:/secret.txt" onOpen={vi.fn()} onClose={vi.fn()} />,
    );
    expect(button('Open in browser')).toBeUndefined();
    await act(async () => button('Copy link').click());
    expect(writeText).toHaveBeenCalledWith('file:///C:/secret.txt');
    expect(document.querySelector('[role=status]')!.textContent).toBe('Copied');
  });
});

describe('outsideUrl', () => {
  it.each([
    [' https://a.b/c\n', 'https://a.b/c'],
    ['//a.b/c', 'https://a.b/c'],
    ['MAILTO:a@b.c', 'MAILTO:a@b.c'],
    ['two.xhtml#a:b', null],
    ['#a', null],
    ['blob:http://x/1', null],
    ['', null],
  ])('%j -> %s', (href, url) => expect(outsideUrl(href)).toBe(url));
});

describe('FootnotePopover', () => {
  const note: Footnote = {
    marker: '3',
    sectionIndex: 1,
    href: 'n#3',
    content: [
      'Text ',
      { tag: 'em', children: ['with'] },
      ' a ',
      { tag: 'a', href: 'javascript:alert(1)', children: ['link'] },
    ],
  };
  const anchor = { left: 10, top: 10, right: 20, bottom: 20 };
  const mount = async () => {
    const on = { onClose: vi.fn(), onGoToNote: vi.fn(), onLink: vi.fn() };
    await show(<FootnotePopover note={note} anchor={anchor} focusHome={() => home} {...on} />);
    return on;
  };
  const dialog = () => document.querySelector('[role=dialog]')!;

  it('shows the note as text, never as a real link, and owns the keyboard', async () => {
    const on = await mount();
    expect(dialog().textContent).toContain('Note 3');
    expect(dialog().textContent).toContain('Text with a link');
    expect(dialog().querySelector('a, [href]')).toBeNull();
    expect(overlays.has('popover')).toBe(true);
    await act(async () => dialog().querySelector<HTMLElement>('[role=link]')!.click());
    expect(on.onLink).toHaveBeenCalledWith('javascript:alert(1)', note);
    await act(async () => button('Go to note').click());
    expect(on.onGoToNote).toHaveBeenCalledWith(note);
  });
  it.each(['Escape', 'PageDown', 'ArrowLeft', ' '])('closes with %s', async (k) => {
    const on = await mount();
    expect(dialog().contains(document.activeElement)).toBe(true);
    await key(k);
    expect(on.onClose).toHaveBeenCalled();
  });
  it('moves within a long note with the arrow keys, Home and End', async () => {
    const on = await mount();
    const body = dialog().querySelector('em')!.parentElement!;
    Object.defineProperty(body, 'scrollHeight', { value: 500 });
    const at: number[] = [];
    for (const k of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'End', 'Home', 'ArrowUp']) {
      await key(k);
      at.push(body.scrollTop);
    }
    expect(at).toEqual([40, 80, 40, 500, 0, 0]);
    expect(on.onClose).not.toHaveBeenCalled();
  });
  it('says that a note is still being read', async () => {
    const pending = { marker: '3', content: null };
    await show(
      <FootnotePopover note={pending} anchor={anchor} onClose={vi.fn()} onGoToNote={vi.fn()} />,
    );
    expect(dialog().textContent).toContain('Note 3');
    expect(dialog().querySelector('[role=status]')!.textContent).toBe('Loading note…');
    expect(button('Go to note')).toBeUndefined();
  });
  it('a press on the page closes it and does nothing else', async () => {
    const on = await mount();
    expect(bookPress()).toBe(true);
    expect(on.onClose).toHaveBeenCalledOnce();
  });
  it('returns focus to the reading surface', async () => {
    await mount();
    await show(
      <FootnotePopover
        note={null}
        anchor={null}
        focusHome={() => home}
        onClose={vi.fn()}
        onGoToNote={vi.fn()}
      />,
    );
    await wait(300);
    expect(document.activeElement).toBe(home);
    expect(bookPress()).toBe(false);
  });
});

describe('reader context menu', () => {
  const ctx: ReaderContext = {
    x: 5,
    y: 5,
    sectionIndex: 0,
    charOffset: 3,
    selection: '',
    searchText: '',
    image: null,
    link: null,
  };
  const act_ = () => ({
    onCopy: vi.fn(),
    onSearch: vi.fn(),
    onViewImage: vi.fn(),
    onCopyLink: vi.fn(),
    onToggleBookmark: vi.fn(),
    onContents: vi.fn(),
    onAppearance: vi.fn(),
  });
  const labels = (c: Partial<ReaderContext>, info = {}) =>
    readerMenuItems({ ...ctx, ...c }, act_(), info).map((i) =>
      i.type === 'separator' ? '-' : i.label,
    );

  it('offers what fits what was clicked', () => {
    const always = ['Add bookmark', '-', 'Contents', 'Appearance'];
    expect(labels({})).toEqual(always);
    expect(labels({}, { bookmarked: true })[0]).toBe('Remove bookmark');
    expect(labels({ selection: 'two\n words', searchText: 'two words' })).toEqual([
      'Copy',
      'Search in book',
      '-',
      ...always,
    ]);
    // Not looked up: a whole paragraph, a selection over several of them, a single letter.
    for (const searchText of ['x'.repeat(201), '', 'x'])
      expect(labels({ selection: 'x', searchText })).toEqual(['Copy', '-', ...always]);
    expect(labels({ image: { src: 'blob:x', alt: '' } })).toEqual(['View picture', '-', ...always]);
    expect(labels({ link: 'https://a.b' })).toEqual(['Copy link address', '-', ...always]);
    expect(labels({ link: 'two.xhtml' })).toEqual(always);
  });
  it('runs a command once, after closing', async () => {
    const log: string[] = [];
    const items = [
      { label: 'One', onSelect: () => log.push('one') },
      { label: 'Two', onSelect: () => log.push('two') },
    ];
    await show(
      <ReaderContextMenu
        at={ctx}
        items={items}
        onClose={() => log.push('close')}
        focusHome={() => home}
      />,
    );
    await act(async () => button('Two').click());
    expect(log).toEqual(['close', 'two']);
  });
  it('slides over the point only where neither side has room for it', () => {
    expect([10, 200, 390].map((y) => tooHigh(322, y, 400))).toEqual([false, true, false]);
    expect([10, 450, 890].map((y) => tooHigh(322, y, 900))).toEqual([false, false, false]);
  });
  it('closes with Escape and on a press on the page', async () => {
    const onClose = vi.fn();
    await show(
      <ReaderContextMenu
        at={ctx}
        items={[{ label: 'One', onSelect: vi.fn() }]}
        onClose={onClose}
      />,
    );
    expect(bookPress()).toBe(true);
    await key('Escape');
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe.each(['link', 'menu', 'picture'])('closing the %s', (what) => {
  it('focuses the text itself, not a control in it', async () => {
    const ui = (on: boolean) => {
      const common = { onClose: vi.fn(), focusHome: () => home };
      if (what === 'link')
        return (
          <FocusHomeContext value={common.focusHome}>
            <ExternalLinkDialog url={on ? 'https://a.b/' : null} onOpen={vi.fn()} onClose={common.onClose} />
          </FocusHomeContext>
        );
      if (what === 'picture')
        return <ImageViewer image={on ? { src: 'data:,', alt: '' } : null} {...common} />;
      const at = { x: 5, y: 5, sectionIndex: 0, charOffset: 0, selection: '', searchText: '', image: null, link: null };
      return <ReaderContextMenu at={on ? at : null} items={[{ label: 'One', onSelect: vi.fn() }]} {...common} />;
    };
    await show(ui(true));
    expect(home.contains(document.activeElement)).toBe(false);
    await show(ui(false));
    await wait(300);
    expect(document.activeElement).toBe(home);
  });
});

describe('image viewer', () => {
  const stage = { width: 1000, height: 500 };
  it('fits large pictures, leaves small ones alone, fills with drawings', () => {
    expect(fitScale({ width: 2000, height: 500 }, stage)).toBeCloseTo(0.484);
    expect(fitScale({ width: 100, height: 100 }, stage)).toBe(1);
    expect(fitScale({ width: 100, height: 100 }, stage, true)).toBeCloseTo(4.68);
  });
  it('keeps the point under the pointer still and the picture on the stage', () => {
    const image = { width: 2000, height: 1000 };
    const v = zoomAt({ scale: 0.5, x: 0, y: 0 }, 1, 200, 100, image, stage);
    expect(v).toEqual({ scale: 1, x: -200, y: -100 });
    expect(clampView({ scale: 1, x: 900, y: -900 }, image, stage)).toEqual({
      scale: 1,
      x: 500,
      y: -250,
    });
    expect(zoomAt(v, 0.01, 0, 0, image, stage)).toEqual({
      scale: fitScale(image, stage),
      x: 0,
      y: 0,
    });
    // Under a toolbar: centred above it when small, and the foot can be pulled clear of it.
    const bar = { ...stage, bottom: 60 };
    expect(clampView({ scale: 0.4, x: 0, y: 0 }, image, bar).y).toBe(-30);
    expect(clampView({ scale: 1, x: 0, y: -900 }, image, bar).y).toBe(-310);
    expect(clampView({ scale: 1, x: 0, y: 900 }, image, bar).y).toBe(250);
    expect(zoomAt(v, 999, 0, 0, image, stage).scale).toBe(4);
  });
  it('is a modal that Escape, Close and a click beside the picture close', async () => {
    const onClose = vi.fn();
    await show(<ImageViewer image={{ src: 'blob:x', alt: 'A map' }} onClose={onClose} />);
    expect(document.querySelector('[role=dialog]')!.getAttribute('aria-label')).toBe(
      'Picture: A map',
    );
    expect(overlays.has('modal')).toBe(true);
    await key('Escape');
    await act(async () => button('Close').click());
    await act(async () => document.querySelector('img')!.parentElement!.click());
    expect(onClose).toHaveBeenCalledTimes(3);
  });
  it('makes way for whatever is opened from the title bar', async () => {
    const onClose = vi.fn();
    await show(<ImageViewer image={{ src: 'blob:x', alt: '' }} onClose={onClose} />);
    await act(async () => overlays.open({ id: 'contents', kind: 'panel', kept: () => true }));
    expect(onClose).toHaveBeenCalledOnce();
  });
  describe('with a picture', () => {
    const img = () => document.querySelector<HTMLImageElement>('[role=dialog] img')!;
    const scale = () => Number(/scale\(([\d.]+)\)/.exec(img().style.transform)![1]);
    const x = () => Number(/translate\((-?[\d.]+)px/.exec(img().style.transform)![1]);
    const onClose = vi.fn();
    const mount = async () => {
      onClose.mockClear();
      // A window of 1000 x 768 and a picture of 2000 x 700.
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(768);
      await show(
        <ImageViewer
          image={{ src: 'blob:x', alt: 'A map' }}
          onClose={onClose}
          focusHome={() => home}
        />,
      );
      Object.defineProperties(img(), {
        naturalWidth: { value: 2000 },
        naturalHeight: { value: 700 },
      });
      await act(async () => void img().dispatchEvent(new Event('load')));
    };
    afterEach(() => void vi.restoreAllMocks());

    it('hears its keys from the moment it opens', async () => {
      await mount();
      expect(scale()).toBeCloseTo(0.484);
      await key('+');
      expect(scale()).toBeCloseTo(0.726);
      await key('1');
      expect(scale()).toBe(1);
      await key('ArrowLeft');
      expect(x()).toBe(80);
      await key('0');
      expect(scale()).toBeCloseTo(0.484);
    });
    it('a zoom button that has nothing left to do keeps the focus', async () => {
      await mount();
      const out = button('Zoom out');
      expect(out.getAttribute('aria-disabled')).toBe('true');
      await key('+');
      expect(out.getAttribute('aria-disabled')).toBeNull();
      out.focus();
      await act(async () => out.click());
      expect(out.getAttribute('aria-disabled')).toBe('true');
      expect(document.activeElement).toBe(out);
      await key('+');
      expect(scale()).toBeCloseTo(0.726);
      const zoomIn = button('Zoom in');
      zoomIn.focus();
      for (let i = 0; i < 9; i++) await act(async () => zoomIn.click());
      expect(zoomIn.getAttribute('aria-disabled')).toBe('true');
      expect(document.activeElement).toBe(zoomIn);
      expect(scale()).toBe(4);
    });
    it('the second click of the double-click that opened it does nothing', async () => {
      await mount();
      const mouse = (type: string, detail: number, clientX = 0) =>
        act(
          async () =>
            void img().dispatchEvent(
              new MouseEvent(type, { bubbles: true, cancelable: true, detail, clientX }),
            ),
        );
      const outside = 5000;
      await mouse('click', 2, outside);
      await mouse('dblclick', 2);
      expect(onClose).not.toHaveBeenCalled();
      expect(scale()).toBeCloseTo(0.484);
      // From the next click on they count.
      await mouse('click', 1);
      await mouse('click', 2);
      await mouse('dblclick', 2);
      expect(scale()).toBeGreaterThan(1);
      await mouse('click', 1, outside);
      expect(onClose).toHaveBeenCalledOnce();
    });
  });
  it('says when the picture is broken', async () => {
    await show(<ImageViewer image={{ src: 'blob:x', alt: '' }} onClose={vi.fn()} />);
    await act(async () => void document.querySelector('img')!.dispatchEvent(new Event('error')));
    expect(document.querySelector('[role=alert]')!.textContent).toContain('could not be shown');
  });
  it('takes pictures of the book only, and draws SVG as an inert image', () => {
    document.body.innerHTML =
      '<img id="a" src="blob:http://x/1" alt=" Fig "><img id="b" src="https://evil.example/x.png">' +
      '<svg id="c"><image href="blob:http://x/2"/></svg><svg id="d"><title>Plan</title><path d="M0 0"/><script>1</script></svg>';
    const at = (id: string) => imageAt(document.getElementById(id));
    expect(at('a')).toEqual({ src: 'blob:http://x/1', alt: 'Fig' });
    expect(at('b')).toBeNull();
    expect(at('c')).toEqual({ src: 'blob:http://x/2', alt: '' });
    expect(at('d')).toMatchObject({
      alt: 'Plan',
      vector: true,
      src: expect.stringMatching(/^data:image\/svg\+xml/),
    });
  });
});
