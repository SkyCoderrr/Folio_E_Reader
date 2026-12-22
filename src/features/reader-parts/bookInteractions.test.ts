// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { BookSource } from '../../engine/book/BookSource';
import { attachBookInteractions, attachSurfaceMenu, type NoteRequest } from './bookInteractions';

const BODY =
  '<p id="p">Some text<sup><a id="note" href="#n">1</a></sup> and <sup><a id="odd" href="#x">2</a></sup>' +
  ' <a id="plain" href="two#a">two</a> <a id="web" href="https://example.com/">web</a></p>' +
  '<p id="n"><a href="#note">1</a> The note.</p><p id="x">Not a note.</p><img id="img" src="blob:null/1" alt="Fig">';
const source = {
  sections: [{ id: 's0' }],
  resolveHref: (h: string) =>
    /^(s0|two)(#|$)/.test(h)
      ? { index: 0, anchor: (d: Document) => d.getElementById(h.split('#')[1]!) }
      : null,
} as unknown as BookSource;

let iframe: HTMLIFrameElement;
let doc: Document;
/** What still reaches the renderer's own listener on the document. */
let renderer: Mock<(id: string) => void>;
let detach: () => void;
const on = {
  onNote: vi.fn<(request: NoteRequest) => void>(),
  onFollow: vi.fn(),
  onExternalLink: vi.fn(),
  onImage: vi.fn(),
  onContext: vi.fn(),
};
beforeEach(() => {
  iframe = document.createElement('iframe');
  document.body.append(iframe);
  doc = iframe.contentDocument!;
  doc.body.innerHTML = BODY;
  renderer = vi.fn();
  doc.addEventListener(
    'click',
    (e) => {
      e.preventDefault();
      renderer((e.target as Element).id);
    },
    true,
  );
  detach = attachBookInteractions({ doc, index: 0 }, source, on);
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});
const click = (id: string, init: MouseEventInit = {}) =>
  doc
    .getElementById(id)!
    .dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ...init }),
    );

describe('attachBookInteractions', () => {
  it('opens a note instead of letting the renderer follow the link', async () => {
    expect(click('note')).toBe(false);
    const [request] = on.onNote.mock.calls[0]!;
    expect(request).toMatchObject({ marker: '1', href: 's0#n' });
    expect(await request.note).toMatchObject({
      marker: '1',
      href: 's0#n',
      content: [{ tag: 'p', children: ['The note.'] }],
    });
    expect(renderer).not.toHaveBeenCalled();
  });
  it('says that a link only looked like a note, also when it cannot be read', async () => {
    click('odd');
    expect(on.onNote.mock.calls[0]![0].href).toBe('s0#x');
    expect(await on.onNote.mock.calls[0]![0].note).toBeNull();
  });
  it('hands out external links and leaves ordinary links and text to the renderer', () => {
    click('web');
    click('plain');
    click('p');
    expect(on.onExternalLink).toHaveBeenCalledWith('https://example.com/');
    expect(renderer.mock.calls.flat()).toEqual(['plain', 'p']);
  });
  it.each([
    [' https://example.com/a\n', 'https://example.com/a'],
    ['//example.com/x', 'https://example.com/x'],
    ['www.example.com', 'www.example.com'], // leads nowhere: the dialog says so
    ['gone.xhtml#a', 'gone.xhtml#a'],
  ])('no dead link: %j', (href, url) => {
    doc.getElementById('plain')!.setAttribute('href', href);
    click('plain');
    expect(on.onExternalLink.mock.calls).toEqual([[url]]);
    expect(renderer).not.toHaveBeenCalled();
  });
  it('follows a link with white space around it, which the renderer would not', () => {
    doc.getElementById('plain')!.setAttribute('href', ' two#a ');
    click('plain');
    expect(on.onFollow).toHaveBeenCalledWith('two#a');
  });
  it('a click where hit areas overlap is for the link whose text is nearest', () => {
    doc.getElementById('p')!.innerHTML =
      '<a id="w" href="two#a">word</a><sup><a id="a" href="#n">1</a><a id="b" href="#x">2</a></sup>';
    // Text at 0-40, 40-48 and 48-56; the markers reach 5 px further.
    const box = (id: string, left: number, right: number, pad: number) => {
      const el = doc.getElementById(id)!;
      if (pad) el.style.padding = `0 ${pad}px`;
      el.getClientRects = () =>
        [{ left: left - pad, right: right + pad, top: 0, bottom: 10 }] as unknown as DOMRectList;
    };
    box('w', 0, 40, 0);
    box('a', 40, 48, 5);
    box('b', 48, 56, 5);
    const at = (id: string, clientX: number) => {
      vi.clearAllMocks();
      click(id, { clientX, clientY: 5 });
      return on.onNote.mock.calls[0]?.[0].marker ?? on.onFollow.mock.calls[0]?.[0];
    };
    expect(at('b', 45)).toBe('1');
    expect(at('b', 50)).toBe('2');
    expect(at('a', 37)).toBe('two#a');
    expect(at('b', 60)).toBe('2');
  });
  it('ignores the click of a press that closed a popup', () => {
    iframe.addEventListener(
      'reader-pointer-down',
      (e) => void ((e as CustomEvent).detail.consumed = true),
    );
    iframe.dispatchEvent(
      new CustomEvent('reader-pointer-down', { bubbles: true, detail: { consumed: false } }),
    );
    click('web');
    expect(on.onExternalLink).not.toHaveBeenCalled();
    click('web', { detail: 0 }); // Enter on the link is not that press
    expect(on.onExternalLink).toHaveBeenCalledOnce();
  });
  describe('pictures', () => {
    const size = (id: string, natural: number, shown: number) => {
      const img = doc.getElementById(id) as HTMLImageElement;
      Object.defineProperties(img, {
        naturalWidth: { value: natural, configurable: true },
        naturalHeight: { value: natural, configurable: true },
      });
      img.getBoundingClientRect = () =>
        ({ left: 0, top: 0, right: shown, bottom: shown, width: shown, height: shown }) as DOMRect;
    };
    const second = (id: string) => {
      click(id, { detail: 2 });
      doc
        .getElementById(id)!
        .dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 }));
    };
    const fig = { src: 'blob:null/1', alt: 'Fig' };
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it('enlarges one that is shown smaller than it is with one click', () => {
      size('img', 3000, 700);
      click('img');
      expect(on.onImage).toHaveBeenCalledWith(fig);
      vi.runAllTimers();
      expect(renderer).not.toHaveBeenCalled();
    });
    it('enlarges any other with two clicks, and the first of them never turns the page', () => {
      size('img', 700, 700);
      click('img');
      vi.advanceTimersByTime(120);
      expect(renderer).not.toHaveBeenCalled();
      second('img');
      vi.runAllTimers();
      expect(on.onImage.mock.calls).toEqual([[fig]]);
      expect(renderer).not.toHaveBeenCalled();
    });
    it('passes a single click on to the renderer when no second one comes', () => {
      size('img', 700, 700);
      const seen = vi.fn<(e: MouseEvent) => void>();
      doc.addEventListener('click', seen, true);
      click('img', { clientX: 612, clientY: 34 });
      vi.runAllTimers();
      expect(renderer.mock.calls.flat()).toEqual(['img']);
      expect(seen.mock.calls[0]![0]).toMatchObject({ clientX: 612, clientY: 34, button: 0 });
      expect(on.onImage).not.toHaveBeenCalled();
    });
    it('never opens a picture that a page turn brought under the pointer', () => {
      size('img', 700, 700);
      click('p');
      second('img');
      expect(on.onImage).not.toHaveBeenCalled();
      expect(renderer.mock.calls.flat()).toEqual(['p', 'img']); // turning pages goes on
    });
    it('leaves ornaments alone', () => {
      size('img', 30, 30);
      click('img');
      second('img');
      expect(on.onImage).not.toHaveBeenCalled();
      expect(renderer.mock.calls.flat()).toEqual(['img', 'img']);
    });
  });
  it('replaces the browser menu and reports selection, picture and link; not in text fields', () => {
    const menu = (id: string) =>
      doc
        .getElementById(id)!
        .dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }),
        );
    expect(menu('web')).toBe(false);
    expect(on.onContext).toHaveBeenLastCalledWith(
      expect.objectContaining({ link: 'https://example.com/', selection: '', sectionIndex: 0 }),
      expect.anything(),
    );
    doc
      .getSelection()!
      .setBaseAndExtent(
        doc.getElementById('p')!.firstChild!,
        5,
        doc.getElementById('p')!.firstChild!,
        9,
      );
    menu('img');
    expect(on.onContext).toHaveBeenLastCalledWith(
      expect.objectContaining({
        selection: 'text',
        searchText: 'text',
        charOffset: 5,
        image: { src: 'blob:null/1', alt: 'Fig' },
      }),
      expect.anything(),
    );
    doc.body.insertAdjacentHTML('beforeend', '<input id="field">');
    expect(menu('field')).toBe(true);
  });
  it('opens the menu by key for the page: its picture, the focused link, the selection', () => {
    const surface = document.createElement('div');
    surface.dataset.readingSurface = '';
    document.body.append(surface);
    // Moving an iframe reloads it: start over inside the surface.
    iframe.remove();
    surface.append(iframe);
    doc = iframe.contentDocument!;
    doc.body.innerHTML = BODY;
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
    surface.getBoundingClientRect = () => rect(100, 0, 800, 600);
    iframe.getBoundingClientRect = () => rect(200, -1000, 600, 5000);
    doc.getElementById('img')!.getBoundingClientRect = () => rect(0, 1200, 300, 200);
    attachBookInteractions({ doc, index: 3 }, source, on);
    const off = attachSurfaceMenu(surface, on.onContext);
    const key = (target: Element) => {
      const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: -1 });
      expect(target.dispatchEvent(e)).toBe(false);
      return on.onContext.mock.lastCall![0];
    };
    const image = { src: 'blob:null/1', alt: 'Fig' };
    const page = { x: 224, y: 64, sectionIndex: 3, charOffset: null, link: null, selection: '' };
    expect(key(surface)).toMatchObject({ ...page, image });
    expect(key(doc.body)).toMatchObject({ ...page, image });
    doc.getElementById('img')!.getBoundingClientRect = () => rect(0, 2200, 300, 200);
    expect(key(surface)).toMatchObject({ ...page, image: null }); // below the page
    const web = doc.getElementById('web')!;
    web.getBoundingClientRect = () => rect(40, 1300, 50, 20);
    expect(key(web)).toMatchObject({ x: 240, y: 320, link: 'https://example.com/' });
    const text = doc.getElementById('p')!.firstChild!;
    doc.getSelection()!.setBaseAndExtent(text, 5, text, 9);
    doc.getSelection()!.getRangeAt(0).getBoundingClientRect = () => rect(10, 1400, 50, 20);
    expect(key(surface)).toMatchObject({ x: 210, y: 420, selection: 'text', charOffset: 5 });
    // Beside the text with the mouse: at the pointer.
    surface.dispatchEvent(
      new MouseEvent('contextmenu', { cancelable: true, button: 2, clientX: 110, clientY: 50 }),
    );
    expect(on.onContext.mock.lastCall![0]).toMatchObject({ x: 110, y: 50 });
    off();
  });
  it('detaches', () => {
    detach();
    click('web');
    expect(on.onExternalLink).not.toHaveBeenCalled();
    expect(doc.querySelector('style')).toBeNull();
  });
});
