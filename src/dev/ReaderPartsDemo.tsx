import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { BookSource } from '../engine/book/BookSource';
import { epubSource } from '../engine/book/epubSource';
import { createLocatorBridge } from '../engine/locator';
import { createRenderer, type ScrollRenderer } from '../engine/renderers/createRenderer';
import { compileStyle } from '../engine/style/compileStyle';
import { BUILTIN_PRESETS } from '../engine/style/readingStyle';
import { clearSearchHits, paintSearchHits, searchMarks } from '../engine/search';
import { SearchController } from '../features/search/searchController';
import { showHit } from '../features/search/showHit';
import { SearchPanel } from '../features/search/SearchPanel';
import { useReaderParts } from '../features/reader-parts/useReaderParts';
import { useSettings } from '../state/settingsStore';
import { Button, Toaster, toast } from '../ui/kit';
import { useFocusHome } from '../ui/useFocusHome';
import { useThemeTokens } from '../ui/useThemeTokens';
import { demoBook } from './readerPartsBook';

const params = new URLSearchParams(location.search);
const PAPER = BUILTIN_PRESETS.find((p) => p.id === 'builtin.sepia')!.style.colors;

/**
 * Dev-only page for the reader parts at #reader-parts: a real renderer, search in a sidebar, and
 * every popup. Flags: ?book=alice|pride-and-prejudice|xiyouji-ch1-3 (default: a small demo book),
 * ?paged, ?light (the Sepia theme).
 */
export default function ReaderPartsDemo() {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<ScrollRenderer | null>(null);
  const base = useSettings((s) => s.effectiveStyle);
  const [style] = useState(() =>
    params.has('light')
      ? { ...base, colors: PAPER }
      : base,
  );
  const [search, setSearch] = useState<SearchController | null>(null);
  const [focusStamp, setFocusStamp] = useState(1);
  const [bookmarked, setBookmarked] = useState(false);
  const docs = useRef(new Map<number, Document>());
  const idle = useCallback(() => () => undefined, []);
  const state = useSyncExternalStore(search?.subscribe ?? idle, () => search?.getState() ?? null);
  useThemeTokens(style.colors);

  useFocusHome(() => host.current, true);
  const parts = useReaderParts({
    theme: {
      ...style.colors,
      fontFamily: style.font.latin,
      fontSizePx: style.font.size,
      lineHeight: style.text.lineHeight,
    },
    bookmarked,
    shortcuts: { search: 'Ctrl+F', bookmark: 'Ctrl+D', contents: 'T', appearance: 'A' },
    onNavigate: (href) => void renderer.current?.goTo({ href }),
    onOpenUrl: async (url) => {
      if (url.includes('fail')) throw new Error('no browser');
      toast(`Opened ${new URL(url).host || url}`);
    },
    onSearch: (text) => {
      search?.setQuery(text);
      setFocusStamp((n) => n + 1);
    },
    onToggleBookmark: () => setBookmarked((b) => !b),
    onContents: () => toast('Contents'),
    onAppearance: () => toast('Appearance'),
    onCopyFailed: () => toast('Could not copy'),
  });
  const { attach } = parts;

  useEffect(() => {
    let live = true;
    let source: BookSource | null = null;
    let controller: SearchController | null = null;
    const mounted = docs.current;
    const paint = () => {
      for (const [i, doc] of mounted) {
        if (!doc.defaultView) mounted.delete(i);
        else {
          const spans = controller?.paintFor(i);
          if (spans) paintSearchHits(doc, { ...spans, colors: searchMarks(style.colors) });
          else clearSearchHits(doc);
        }
      }
    };
    void (async () => {
      const name = params.get('book');
      const book = name ? await epubSource(`/tests/fixtures/${name}.epub`) : demoBook();
      if (!live) return book.destroy();
      source = book;
      const r = createRenderer(
        { flow: params.has('paged') ? 'paged' : 'scroll', pagesPerView: 1 },
        { locatorBridge: createLocatorBridge(book.sections.length) },
      ).renderer;
      renderer.current = r;
      r.on('load', (e) => {
        mounted.set(e.index, e.doc);
        attach(e, book);
        paint();
      });
      controller = new SearchController(book, {
        position: () => r.getLocator(),
        open: (hit) => void showHit(r, hit, host.current!),
      });
      controller.subscribe(paint);
      Object.assign(window, { __parts: { book, renderer: r, search: controller } });
      await r.mount(host.current!, book, compileStyle(style));
      if (live) setSearch(controller);
    })();
    return () => {
      live = false;
      controller?.dispose();
      renderer.current?.destroy();
      source?.destroy();
      mounted.clear();
    };
  }, [attach, style]);

  return (
    <div style={{ display: 'flex', height: '100vh', background: style.colors.background }}>
      <aside
        style={{
          flex: 'none',
          display: 'flex',
          flexDirection: 'column',
          width: 'var(--sidebar-width)',
          paddingTop: 'var(--titlebar-h)',
          background: 'var(--surface-1)',
          borderInlineEnd: '1px solid var(--border)',
        }}
      >
        {search && state && (
          <SearchPanel
            state={state}
            focusStamp={focusStamp}
            onQueryChange={search.setQuery}
            onOpen={search.open}
            onStep={search.step}
            onRetry={search.retry}
            onShowMore={search.showMore}
            onClose={() => host.current?.focus()}
          />
        )}
      </aside>
      <main style={{ position: 'relative', flex: 1, minWidth: 0 }}>
        <div
          ref={host}
          className="reader-mount"
          data-reading-surface=""
          tabIndex={-1}
          style={{ outline: 'none' }}
        />
        {parts.open && <span data-testid="part-open" hidden />}
      </main>
      <div style={{ position: 'fixed', right: 12, top: 6 }}>
        <Button variant="ghost" onClick={() => setFocusStamp((n) => n + 1)}>
          Find
        </Button>
      </div>
      {parts.element}
      <Toaster />
    </div>
  );
}
