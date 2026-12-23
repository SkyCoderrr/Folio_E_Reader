import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { BookSource } from '../../engine/book/BookSource';
import type { LoadEvent } from '../../engine/renderers/Renderer';
import { attachBookInteractions, attachSurfaceMenu, type NoteRequest } from './bookInteractions';
import { copyText } from './clipboard';
import { ExternalLinkDialog } from './ExternalLinkDialog';
import { outsideUrl } from './externalUrl';
import { FootnotePopover, type NoteTheme, type PendingNote } from './FootnotePopover';
import { bookHref, type Footnote } from './footnotes';
import { ImageViewer, type ViewerImage } from './ImageViewer';
import { surfaceOf, useBookMove, type AnchorRect, type Place } from './place';
import { ReaderContextMenu } from './ReaderContextMenu';
import type { ReaderContext } from './readerContext';
import { readerMenuItems, type ReaderMenuInfo } from './readerMenu';
import type { SelectionActions } from './selectionMenu';
import { useLast } from './useLast';

export interface ReaderPartsOptions
  extends ReaderMenuInfo, Pick<SelectionActions, 'onCopyWithSource' | 'onEarlier' | 'onKeep'> {
  theme: NoteTheme;
  /** Every link into the book, in the text or in a note. */
  onNavigate: (href: string) => void;
  /** invoke('open_external_url', { url }); may reject. */
  onOpenUrl: (url: string) => Promise<unknown> | void;
  onSearch: (text: string) => void;
  /** Keep a note beside the page. */
  onKeepNote?: (note: Footnote) => void;
  /** BookInteractionHandlers.onText. */
  onText?: (sectionIndex: number, x: number, y: number) => boolean;
  onToggleBookmark: (context: ReaderContext) => void;
  onContents: () => void;
  onAppearance: () => void;
  /** Copying failed; e.g. a toast. */
  onCopyFailed?: () => void;
}

type Open =
  | {
      kind: 'note';
      note: Footnote | PendingNote;
      anchor: AnchorRect;
      place: Place;
      source: BookSource;
    }
  | { kind: 'menu'; context: ReaderContext }
  | { kind: 'image'; image: ViewerImage }
  | { kind: 'link'; url: string };

export interface ReaderParts {
  /** Stable. Call for every renderer 'load' event with the book it belongs to. */
  attach: (event: LoadEvent, source: BookSource) => () => void;
  /** Stable. The context menu for something that was not right-clicked. */
  openMenu: (context: ReaderContext) => void;
  open: boolean;
  /**
   * The picture viewer or the link dialog is open: keep the chrome from hiding (ReaderChrome
   * menuOpen). They leave the title bar free and rely on it. A note or the menu does not bring it up.
   */
  covers: boolean;
  close: () => void;
  /** Render once, anywhere in the reader (everything is portalled). */
  element: ReactNode;
}

/** A note that takes longer than this to read says so. */
const LOADING_MS = 250;

/** All reader parts with one of them open at a time. */
export function useReaderParts(options: ReaderPartsOptions): ReaderParts {
  const [open, setOpen] = useState<Open | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  const [parts] = useState(() => {
    /** What is open as of now; `open` is that of the last render. */
    let now: Open | null = null;
    // A note is read from the book while the reader goes on. Whatever they do next (`turn` changes)
    // or a marker that has left the page makes it, and the jump of a link that is no note, unwanted.
    let turn = 0;
    let waiting = false; // for a note, with nothing on screen yet
    const put = (next: Open | null) => {
      now = next;
      waiting = false;
      setOpen(next);
    };
    const show = (next: Open | null) => {
      turn++;
      put(next);
    };
    const end = (kind: Open['kind']) => () => {
      if (now?.kind === kind) show(null);
    };
    return {
      show,
      close: () => show(null),
      /** Each part ends only itself: another one may have taken its place by then. */
      end: { note: end('note'), menu: end('menu'), image: end('image'), link: end('link') },
      /** For a note, until `wanted` is false. */
      wait: () => {
        show(null);
        waiting = true;
        const mine = turn;
        return { wanted: () => turn === mine, put };
      },
      goOn: () => {
        if (waiting) show(null);
      },
    };
  });
  const { show, close, end } = parts;
  useEffect(() => {
    const acts = ['keydown', 'pointerdown', 'reader-pointer-down'];
    acts.forEach((type) => window.addEventListener(type, parts.goOn, true));
    return () => {
      parts.goOn();
      acts.forEach((type) => window.removeEventListener(type, parts.goOn, true));
    };
  }, [parts]);
  const showNote = useCallback(
    ({ marker, place, note, href }: NoteRequest, source: BookSource) => {
      const { wanted, put } = parts.wait();
      /** Shows it at the marker, if that is still on the page. */
      const appear = (content: Footnote | PendingNote) => {
        const anchor = place.shown() ? place.rect() : null;
        if (anchor) put({ kind: 'note', note: content, anchor, place, source });
        else parts.close();
      };
      const slow = setTimeout(() => {
        if (wanted()) appear({ marker, content: null });
      }, LOADING_MS);
      void note.then((found) => {
        clearTimeout(slow);
        if (!wanted()) return;
        if (found) return appear(found);
        const here = place.shown();
        parts.close();
        if (here) latest.current.onNavigate(href);
      });
    },
    [parts],
  );

  const openMenu = useCallback((context: ReaderContext) => show({ kind: 'menu', context }), [show]);
  const surface = useRef<{ el: Element; off: () => void } | null>(null);
  useEffect(
    () => () => {
      surface.current?.off();
      surface.current = null;
    },
    [],
  );
  const attach = useCallback(
    (event: LoadEvent, book: BookSource) => {
      const frame = event.doc.defaultView?.frameElement as HTMLIFrameElement | null | undefined;
      const el = frame && surfaceOf(frame);
      if (el && el !== surface.current?.el) {
        surface.current?.off();
        surface.current = { el, off: attachSurfaceMenu(el, openMenu) };
      }
      return attachBookInteractions(event, book, {
        onNote: (request) => showNote(request, book),
        onFollow: (href) => latest.current.onNavigate(href),
        onExternalLink: (url) => show({ kind: 'link', url }),
        onImage: (image) => show({ kind: 'image', image }),
        onText: (...at) => latest.current.onText?.(...at) ?? false,
        onContext: openMenu,
      });
    },
    [show, showNote, openMenu],
  );
  useBookMove(open && 'place' in open ? open.place : null, close);
  const context = open?.kind === 'menu' ? open.context : null;
  const clicked = useLast(context);
  const copy = (text: string) =>
    void copyText(text).then((ok) => {
      if (!ok) options.onCopyFailed?.();
    });
  const items = clicked
    ? readerMenuItems(
        clicked,
        {
          onCopy: copy,
          onCopyLink: copy,
          onCopyWithSource: options.onCopyWithSource,
          onEarlier: options.onEarlier,
          onKeep: options.onKeep,
          onSearch: options.onSearch,
          onViewImage: (image) => show({ kind: 'image', image }),
          onToggleBookmark: options.onToggleBookmark,
          onContents: options.onContents,
          onAppearance: options.onAppearance,
        },
        options,
      )
    : [];

  const { theme } = options;
  const follow = (href: string, note: Footnote) => {
    if (open?.kind !== 'note') return;
    const url = outsideUrl(href);
    if (url) return show({ kind: 'link', url });
    const to = bookHref(open.source, note.sectionIndex, href.trim());
    if (!open.source.resolveHref(to)) return show({ kind: 'link', url: href.trim() });
    close();
    options.onNavigate(to);
  };
  return {
    attach,
    openMenu,
    open: open !== null,
    covers: open?.kind === 'image' || open?.kind === 'link',
    close,
    element: (
      <>
        <FootnotePopover
          note={open?.kind === 'note' ? open.note : null}
          anchor={open?.kind === 'note' ? open.anchor : null}
          theme={theme}
          onClose={end.note}
          onGoToNote={(note) => {
            close();
            options.onNavigate(note.href);
          }}
          onKeep={
            options.onKeepNote &&
            ((note) => {
              close();
              options.onKeepNote?.(note);
            })
          }
          onLink={follow}
        />
        <ReaderContextMenu at={context} items={items} onClose={end.menu} />
        <ImageViewer image={open?.kind === 'image' ? open.image : null} onClose={end.image} />
        <ExternalLinkDialog
          url={open?.kind === 'link' ? open.url : null}
          onOpen={options.onOpenUrl}
          onClose={end.link}
        />
      </>
    ),
  };
}
