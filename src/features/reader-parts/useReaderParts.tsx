import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { BookSource } from '../../engine/book/BookSource';
import type { LoadEvent } from '../../engine/renderers/Renderer';
import { attachBookInteractions } from './bookInteractions';
import { copyText } from './clipboard';
import { ExternalLinkDialog } from './ExternalLinkDialog';
import { FootnotePopover, type AnchorRect, type NoteTheme } from './FootnotePopover';
import { bookHref, type Footnote } from './footnotes';
import { ImageViewer, type ViewerImage } from './ImageViewer';
import { ReaderContextMenu } from './ReaderContextMenu';
import type { ReaderContext } from './readerContext';
import { readerMenuItems, type ReaderMenuInfo } from './readerMenu';
import { useLast } from './useLast';

export interface ReaderPartsOptions extends ReaderMenuInfo {
  theme: NoteTheme;
  /** renderer.goTo({ href }), recorded in the jump history. */
  onNavigate: (href: string) => void;
  /** invoke('open_external_url', { url }); may reject. */
  onOpenUrl: (url: string) => Promise<unknown> | void;
  onSearch: (text: string) => void;
  onToggleBookmark: (context: ReaderContext) => void;
  onContents: () => void;
  onAppearance: () => void;
  /** Copying failed; e.g. a toast. */
  onCopyFailed?: () => void;
  focusHome?: () => HTMLElement | null;
}

type Open =
  | { kind: 'note'; note: Footnote; anchor: AnchorRect }
  | { kind: 'menu'; context: ReaderContext }
  | { kind: 'image'; image: ViewerImage }
  | { kind: 'link'; url: string };

export interface ReaderParts {
  /** Stable. Call for every renderer 'load' event with the book it belongs to. */
  attach: (event: LoadEvent, source: BookSource) => () => void;
  /** Something is open: keep the chrome from hiding (ReaderChrome menuOpen). */
  open: boolean;
  close: () => void;
  /** Render once, anywhere in the reader (everything is portalled). */
  element: ReactNode;
}

/** All reader parts with one of them open at a time. */
export function useReaderParts(options: ReaderPartsOptions): ReaderParts {
  const [open, setOpen] = useState<Open | null>(null);
  const [source, setSource] = useState<BookSource | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const close = useCallback(() => setOpen(null), []);
  const attach = useCallback(
    (event: LoadEvent, book: BookSource) =>
      attachBookInteractions(event, book, {
        onNote: (note, anchor) => {
          setSource(book);
          setOpen({ kind: 'note', note, anchor });
        },
        onFollow: (href) => latest.current.onNavigate(href),
        onExternalLink: (url) => setOpen({ kind: 'link', url }),
        onImage: (image) => setOpen({ kind: 'image', image }),
        onContext: (context) => setOpen({ kind: 'menu', context }),
      }),
    [],
  );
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
          onSearch: options.onSearch,
          onViewImage: (image) => setOpen({ kind: 'image', image }),
          onToggleBookmark: options.onToggleBookmark,
          onContents: options.onContents,
          onAppearance: options.onAppearance,
        },
        options,
      )
    : [];

  const { theme, focusHome } = options;
  const follow = (href: string, note: Footnote) => {
    if (/^(?!blob:)[a-z][a-z\d+.-]*:/i.test(href)) return setOpen({ kind: 'link', url: href });
    close();
    if (source) options.onNavigate(bookHref(source, note.sectionIndex, href));
  };
  return {
    attach,
    open: open !== null,
    close,
    element: (
      <>
        <FootnotePopover
          note={open?.kind === 'note' ? open.note : null}
          anchor={open?.kind === 'note' ? open.anchor : null}
          theme={theme}
          onClose={close}
          onGoToNote={(note) => {
            close();
            options.onNavigate(note.href);
          }}
          onLink={follow}
          focusHome={focusHome}
        />
        <ReaderContextMenu at={context} items={items} onClose={close} focusHome={focusHome} />
        <ImageViewer
          image={open?.kind === 'image' ? open.image : null}
          background={theme.background}
          foreground={theme.text}
          onClose={close}
          focusHome={focusHome}
        />
        <ExternalLinkDialog
          url={open?.kind === 'link' ? open.url : null}
          onOpen={options.onOpenUrl}
          onClose={close}
          focusHome={focusHome}
        />
      </>
    ),
  };
}
