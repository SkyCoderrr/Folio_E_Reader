/**
 * Connects one mounted section document to the reader parts: note links, links that leave the
 * book, pictures and the context menu. Listens on the section's window, before the renderer's own
 * document listeners, so a click handled here neither follows the link nor turns the page; every
 * other click is left alone.
 */
import type { BookSource } from '../../engine/book/BookSource';
import { SURFACE_PRESS, type SurfacePress } from '../../engine/input/pressArbiter';
import type { LoadEvent } from '../../engine/renderers/Renderer';
import { outsideUrl } from './externalUrl';
import {
  bookHref,
  findFootnote,
  linkAtPoint,
  markerOf,
  NOTE_MARKER_CSS,
  noteLinkKind,
  type Footnote,
} from './footnotes';
import type { ViewerImage } from './ImageViewer';
import { placeOf, surfaceOf, type Place } from './place';
import {
  clickEnlarges,
  fromKeyboard,
  imageAt,
  noteSection,
  pageContext,
  pictureAt,
  readerContext,
  type ReaderContext,
} from './readerContext';

/** A click on a note link. The note may take a while: its section is read from the book. */
export interface NoteRequest {
  marker: string;
  place: Place;
  /** null: it only looked like a note; follow `href` with renderer.goTo({ href }). */
  note: Promise<Footnote | null>;
  href: string;
}
export interface BookInteractionHandlers {
  onNote(request: NoteRequest): void;
  /** A link into the book that the renderer would not follow as it is: renderer.goTo({ href }). */
  onFollow(href: string): void;
  /** A link out of the book, or one that leads nowhere (ExternalLinkDialog tells them apart). */
  onExternalLink(url: string): void;
  onImage(image: ViewerImage): void;
  /** A click on anything else in the text; true when something there answered it (a highlight). */
  onText?(sectionIndex: number, x: number, y: number): boolean;
  /** `place`: what the menu belongs to; close it when that moves. */
  onContext(context: ReaderContext, place: Place): void;
}

const FIELDS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** How long a click on a picture waits for a second one before it may turn the page. */
const SECOND_CLICK_MS = 300;

/** Call for every renderer 'load' event. The listeners go with the document; returns an early off. */
export function attachBookInteractions(
  { doc, index }: LoadEvent,
  source: BookSource,
  on: BookInteractionHandlers,
): () => void {
  const win = doc.defaultView;
  const iframe = win?.frameElement as HTMLIFrameElement | null;
  if (!win || !iframe) return () => undefined;
  noteSection(iframe, index);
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
  let press: SurfacePress | null = null;
  const report = (e: Event) => void (press = (e as CustomEvent<SurfacePress>).detail);
  iframe.addEventListener(SURFACE_PRESS, report);
  offs.push(() => iframe.removeEventListener(SURFACE_PRESS, report));

  const clickLink = (e: MouseEvent, target: Element) => {
    const a = e.detail > 0 ? linkAtPoint(target, e.clientX, e.clientY) : target;
    const written = a.getAttribute('href')!;
    const raw = written.trim();
    if (!raw) return;
    const url = outsideUrl(raw);
    if (url) {
      take(e);
      on.onExternalLink(url);
      return;
    }
    const href = bookHref(source, index, raw);
    if (noteLinkKind(a)) {
      take(e);
      const note = findFootnote(source, index, a).catch((error: unknown) => {
        console.warn('[reader] note', error);
        return null;
      });
      on.onNote({ marker: markerOf(a), place: placeOf(a, iframe), note, href });
    } else if (!source.resolveHref(href)) {
      take(e);
      on.onExternalLink(raw);
    } else if (a !== target || raw !== written) {
      take(e);
      on.onFollow(href);
    }
  };

  /**
   * A picture shown smaller than it is opens with one click, any other with two. The first of
   * those two would turn the page under the second (paged flow), so it is held back until it is
   * clear that no second one follows, and then sent again.
   */
  let pressed: Element | null = null; // the picture the last single click was on
  let held = 0;
  let resent: Event | null = null;
  const release = () => window.clearTimeout(held);
  offs.push(release);
  const clickPicture = (e: MouseEvent, target: Element) => {
    if (e === resent) return;
    const picture = pictureAt(target);
    if (e.detail > 1) {
      // Clicks in quick succession that did not start on this picture are turning pages.
      if (!picture || picture !== pressed) pressed = null;
      else {
        release();
        take(e); // 'dblclick' follows
      }
      return;
    }
    pressed = picture;
    if (clickEnlarges(target)) {
      take(e);
      on.onImage(imageAt(target)!);
    } else if (picture && e.detail === 1 && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
      take(e);
      const { clientX, clientY } = e;
      held = window.setTimeout(() => {
        resent = new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          detail: 1,
          clientX,
          clientY,
        });
        target.dispatchEvent(resent);
      }, SECOND_CLICK_MS);
    }
  };

  listen('click', (e) => {
    if (e.button !== 0 || (e.detail > 0 && press?.consumed && e !== resent)) return;
    const target = e.target as Element;
    const a = target.closest?.('a[href], area[href]');
    if (a) clickLink(e, a);
    else if (e.detail > 0 && e !== resent && on.onText?.(index, e.clientX, e.clientY)) take(e);
    else clickPicture(e, target);
  });
  listen('dblclick', (e) => {
    const picture = (e.target as Element).closest?.('a[href]') ? null : pictureAt(e.target);
    if (!picture || picture !== pressed) return;
    take(e);
    on.onImage(imageAt(picture)!);
  });
  listen('pointerover', (e) => {
    const el = e.target as HTMLElement;
    if (el.localName === 'img') el.style.cursor = clickEnlarges(el) ? 'zoom-in' : '';
  });
  listen('contextmenu', (e) => {
    const target = e.target as Element;
    if (target.closest?.(FIELDS)) return;
    take(e);
    release();
    const surface = surfaceOf(iframe);
    const asked =
      (fromKeyboard(e) && surface && pageContext(surface, { target })) ||
      readerContext(e, iframe, index);
    on.onContext(asked.context, asked.place);
  });

  const style = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
  style.textContent = NOTE_MARKER_CSS;
  (doc.head ?? doc.documentElement).prepend(style); // the renderers keep their own styles last
  offs.push(() => style.remove());
  return () => offs.splice(0).forEach((off) => off());
}

/** The same menu when the key or the pointer is on the reading surface beside the book pages. */
export function attachSurfaceMenu(
  surface: Element,
  onContext: BookInteractionHandlers['onContext'],
): () => void {
  const menu = (event: Event) => {
    const e = event as MouseEvent;
    if (e.defaultPrevented) return;
    e.preventDefault();
    const asked = pageContext(surface, {
      at: fromKeyboard(e) ? undefined : { x: e.clientX, y: e.clientY },
    });
    if (asked) onContext(asked.context, asked.place);
  };
  surface.addEventListener('contextmenu', menu);
  return () => surface.removeEventListener('contextmenu', menu);
}
