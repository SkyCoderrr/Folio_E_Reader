/**
 * Connects one mounted section document to the reader parts: note links, links that leave the
 * book, pictures and the context menu. Listens on the section's window, before the renderer's own
 * document listeners, so a click handled here neither follows the link nor turns the page; every
 * other click is left alone.
 */
import type { BookSource } from '../../engine/book/BookSource';
import type { LoadEvent } from '../../engine/renderers/Renderer';
import type { AnchorRect } from './FootnotePopover';
import { bookHref, findFootnote, NOTE_MARKER_CSS, noteLinkKind, type Footnote } from './footnotes';
import type { ViewerImage } from './ImageViewer';
import {
  clickEnlarges,
  hostRect,
  imageAt,
  readerContext,
  type ReaderContext,
} from './readerContext';

export interface BookInteractionHandlers {
  onNote(note: Footnote, anchor: AnchorRect): void;
  /** A link that looked like a note but is not one: renderer.goTo({ href }). */
  onFollow(href: string): void;
  onExternalLink(url: string): void;
  onImage(image: ViewerImage): void;
  onContext(context: ReaderContext): void;
}

const EXTERNAL = /^(?!blob:)[a-z][a-z\d+.-]*:/i;
const FIELDS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** Call for every renderer 'load' event. The listeners go with the document; returns an early off. */
export function attachBookInteractions(
  { doc, index }: LoadEvent,
  source: BookSource,
  on: BookInteractionHandlers,
): () => void {
  const win = doc.defaultView;
  const iframe = win?.frameElement as HTMLIFrameElement | null;
  if (!win || !iframe) return () => undefined;
  const offs: (() => void)[] = [];
  const listen = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void) => {
    win.addEventListener(type, fn, true);
    offs.push(() => win.removeEventListener(type, fn, true));
  };
  const take = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };

  // The press may already have closed a popup. That is decided further up, after this frame has
  // reported it, so keep the report and read it when the click comes.
  let press: CustomEvent<{ consumed: boolean }> | null = null;
  const report = (e: Event) => void (press = e as CustomEvent<{ consumed: boolean }>);
  iframe.addEventListener('reader-pointer-down', report);
  offs.push(() => iframe.removeEventListener('reader-pointer-down', report));

  listen('click', (e) => {
    if (e.button !== 0 || (e.detail > 0 && press?.detail.consumed)) return;
    const target = e.target as Element;
    const a = target.closest?.('a[href], area[href]');
    if (!a) {
      if (e.detail > 1 || !clickEnlarges(target)) return;
      const image = imageAt(target);
      if (!image) return;
      take(e);
      on.onImage(image);
      return;
    }
    const raw = a.getAttribute('href')!;
    if (EXTERNAL.test(raw)) {
      take(e);
      on.onExternalLink(raw);
    } else if (noteLinkKind(a)) {
      take(e);
      const anchor = hostRect(a, iframe);
      const follow = () => on.onFollow(bookHref(source, index, raw));
      findFootnote(source, index, a).then(
        (note) => (note ? on.onNote(note, anchor) : follow()),
        (error) => {
          console.warn('[reader] note', error);
          follow();
        },
      );
    }
  });
  listen('dblclick', (e) => {
    const target = e.target as Element;
    if (target.closest?.('a[href]')) return;
    const image = imageAt(target);
    const box = target.getBoundingClientRect();
    if (!image || Math.max(box.width, box.height) < 48) return; // ornaments
    take(e);
    on.onImage(image);
  });
  listen('pointerover', (e) => {
    const el = e.target as HTMLElement;
    if (el.localName === 'img') el.style.cursor = clickEnlarges(el) ? 'zoom-in' : '';
  });
  listen('contextmenu', (e) => {
    if ((e.target as Element).closest?.(FIELDS)) return;
    take(e);
    on.onContext(readerContext(e, iframe, index));
  });

  const style = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
  style.textContent = NOTE_MARKER_CSS;
  (doc.head ?? doc.documentElement).prepend(style); // the renderers keep their own styles last
  offs.push(() => style.remove());
  return () => offs.splice(0).forEach((off) => off());
}
