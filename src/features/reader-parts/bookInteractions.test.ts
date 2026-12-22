// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { BookSource } from '../../engine/book/BookSource';
import { attachBookInteractions } from './bookInteractions';

const BODY =
  '<p id="p">Some text<sup><a id="note" href="#n">1</a></sup> and <sup><a id="odd" href="#x">2</a></sup>' +
  ' <a id="plain" href="two#a">two</a> <a id="web" href="https://example.com/">web</a></p>' +
  '<p id="n"><a href="#note">1</a> The note.</p><p id="x">Not a note.</p><img id="img" src="blob:null/1" alt="Fig">';
const source = {
  sections: [{ id: 's0' }],
  resolveHref: (h: string) => ({
    index: 0,
    anchor: (d: Document) => d.getElementById(h.split('#')[1]!),
  }),
} as unknown as BookSource;

let iframe: HTMLIFrameElement;
let doc: Document;
/** What still reaches the renderer's own listener on the document. */
let renderer: Mock<(id: string) => void>;
let detach: () => void;
const on = {
  onNote: vi.fn(),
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
    await vi.waitFor(() => expect(on.onNote).toHaveBeenCalledOnce());
    expect(on.onNote.mock.calls[0]![0]).toMatchObject({
      marker: '1',
      href: 's0#n',
      content: [{ tag: 'p', children: ['The note.'] }],
    });
    expect(renderer).not.toHaveBeenCalled();
  });
  it('follows a link that only looked like a note', async () => {
    click('odd');
    await vi.waitFor(() => expect(on.onFollow).toHaveBeenCalledWith('s0#x'));
    expect(on.onNote).not.toHaveBeenCalled();
  });
  it('hands out external links and leaves ordinary links and text to the renderer', () => {
    click('web');
    click('plain');
    click('p');
    expect(on.onExternalLink).toHaveBeenCalledWith('https://example.com/');
    expect(renderer.mock.calls.flat()).toEqual(['plain', 'p']);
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
  it('enlarges a picture shown smaller than it is, never a small one', () => {
    const img = doc.getElementById('img') as HTMLImageElement;
    const size = (natural: number, shown: number) => {
      Object.defineProperties(img, {
        naturalWidth: { value: natural, configurable: true },
        naturalHeight: { value: natural, configurable: true },
      });
      img.getBoundingClientRect = () =>
        ({ left: 0, top: 0, width: shown, height: shown }) as DOMRect;
    };
    size(3000, 700);
    click('img');
    expect(on.onImage).toHaveBeenCalledWith({ src: 'blob:null/1', alt: 'Fig' });
    size(700, 700);
    click('img');
    expect(on.onImage).toHaveBeenCalledOnce();
    expect(renderer.mock.calls.flat()).toEqual(['img']);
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
        charOffset: 5,
        image: { src: 'blob:null/1', alt: 'Fig' },
      }),
    );
    doc.body.insertAdjacentHTML('beforeend', '<input id="field">');
    expect(menu('field')).toBe(true);
  });
  it('detaches', () => {
    detach();
    click('web');
    expect(on.onExternalLink).not.toHaveBeenCalled();
    expect(doc.querySelector('style')).toBeNull();
  });
});
