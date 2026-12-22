import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { Search, Settings as SettingsIcon } from 'lucide-react';
import type { BookRecord, LibrarySort } from '@contract/types';
import { Button } from '../../ui/kit';
import type { MenuEntry } from '../../ui/Menu';
import { IconButton } from '../../ui/IconButton';
import { TitleBar } from '../../ui/TitleBar';
import { useShortcuts } from '../../ui/useShortcut';
import { useSettings } from '../../state/settingsStore';
import { overlays } from '../../state/overlayStore';
import { installKeyRouter } from '../../engine/input/keyRouter';
import { effectiveKeymap, eventChord } from '../../engine/input/keymap';
import { BookDetailsDialog } from './BookDetailsDialog';
import { BookCard, BookRow, ListHeader } from './BookItems';
import { BookMenu } from './BookMenu';
import { ContinueShelf } from './ContinueShelf';
import { CARD_PAD, GAP, gridMetrics, ROW } from './gridMetrics';
import { LibraryToolbar } from './LibraryToolbar';
import { RemoveBooksDialog } from './RemoveBooksDialog';
import {
  bookNoun,
  filterBooks,
  isContractSort,
  isFinished,
  optionId,
  PROGRESS_FILTERS,
  searchBooks,
  sortBooks,
  sortByColumn,
  type ColumnSort,
  type FormatFilter,
  type ProgressFilter,
  type SortDir,
  type SortKey,
} from './libraryModel';
import { quietFocus } from './quietFocus';
import { useVirtualRows, useWidth } from './useVirtualRows';
import styles from './LibraryView.module.css';

export interface LibraryViewProps {
  libraryOffline?: boolean;
  /** 'loading' and 'error' describe `books` that were never read. Default 'ready'. */
  status?: 'loading' | 'ready' | 'error';
  /** Why the library could not be read, in the user's words. */
  problem?: string;
  onRetry?(): void;
  books: BookRecord[];
  view: 'grid' | 'list';
  /** ms of reading left per book id; absent until 5 active minutes (ST-05). */
  timeLeftMs?: Record<string, number>;
  sort: LibrarySort;
  sortDir: SortDir;
  /** Format or Time left, which have no contract sort: wins over `sort` while set. */
  columnSort?: ColumnSort | null;
  filter: ProgressFilter;
  formatFilter: FormatFilter;
  query: string;
  selection: string[];
  /** Books to scroll to; a new object each time. */
  reveal?: { ids: string[] } | null;
  /** Where the list was left; restored when the library is shown again. */
  scrollTop?: number;
  importing: { done: number; total: number } | null;
  coverUrl(book: BookRecord): string | null;
  onViewChange(view: 'grid' | 'list'): void;
  onSortChange(sort: LibrarySort, dir: SortDir): void;
  onColumnSortChange?(sort: ColumnSort): void;
  onFilterChange(filter: ProgressFilter): void;
  onFormatFilterChange(format: FormatFilter): void;
  onQueryChange(query: string): void;
  onSelectionChange(ids: string[]): void;
  onLeave?(scrollTop: number): void;
  onOpen(id: string): void;
  onRemove(ids: string[]): void;
  onSetFinished?(ids: string[], finished: boolean): void;
  onAddBooks(): void;
  onSettings?(): void;
  onStats?(): void;
  onEncoding?(id: string): void;
  onChapterDetection?(id: string): void;
}

const itemOf = (target: EventTarget | null) =>
  (target as Element | null)?.closest<HTMLElement>('[data-book-id]') ?? null;

export function LibraryView(props: LibraryViewProps) {
  const {
    books,
    status = 'ready',
    view,
    timeLeftMs,
    sort,
    sortDir,
    columnSort = null,
    filter,
    formatFilter,
    query,
    selection,
    reveal,
    importing,
    coverUrl,
    onViewChange,
    onSelectionChange,
    onQueryChange,
    onOpen,
    onAddBooks,
  } = props;

  const sortKey: SortKey = columnSort?.key ?? sort;
  const dir = columnSort?.dir ?? sortDir;
  const sorted = useMemo(() => {
    const rows = sortBooks(books, sort, sortDir);
    return columnSort ? sortByColumn(rows, columnSort, timeLeftMs) : rows;
  }, [books, sort, sortDir, columnSort, timeLeftMs]);
  const shown = useMemo(
    () => searchBooks(filterBooks(sorted, filter, formatFilter), query),
    [sorted, filter, formatFilter, query],
  );
  const indexOf = useMemo(() => new Map(shown.map((b, i) => [b.id, i])), [shown]);
  // Every action works on this: what a search or a filter hides is never opened, marked or removed.
  const chosen = useMemo(() => selection.filter((id) => indexOf.has(id)), [selection, indexOf]);
  const selected = useMemo(() => new Set(chosen), [chosen]);

  // The keyboard's place: the last item touched, else the end of the selection. When that book is
  // gone (removed, marked, filtered out) the one that took its place.
  const [cursor, setCursor] = useState<{ id: string; index: number } | null>(null);
  const cursorAt =
    cursor && (selected.has(cursor.id) || !chosen.length) ? indexOf.get(cursor.id) : undefined;
  const activeIndex =
    cursorAt ??
    indexOf.get(chosen[chosen.length - 1] ?? '') ??
    Math.max(0, Math.min(cursor?.index ?? 0, shown.length - 1));
  const active = shown[activeIndex];

  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | null>(null);
  const typed = useRef({ text: '', at: 0 });
  const [menu, setMenu] = useState({
    open: false,
    x: 0,
    y: 0,
    ids: [] as string[],
    keyboard: false,
  });
  const menuFrom = useRef<HTMLElement | null>(null);
  const [removing, setRemoving] = useState<string[] | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const shortcut = useShortcuts();

  const empty = status === 'ready' && books.length === 0;
  const ready = status === 'ready' && !empty;
  const width = useWidth(contentRef, ready);
  const grid = gridMetrics(width || 1000);
  const columns = view === 'grid' ? grid.columns : 1;
  const stride = view === 'grid' ? grid.stride : ROW;
  const rows = Math.ceil(shown.length / columns);
  const [firstRow, endRow] = useVirtualRows(scrollRef, listRef, rows, stride);
  const first = firstRow * columns;
  const rendered = shown.slice(first, endRow * columns);

  /** Brings an item into the part of the list the sticky toolbar leaves free. */
  const scrollToIndex = (index: number) => {
    const box = scrollRef.current;
    const list = listRef.current;
    if (!box || !list) return;
    const top =
      list.getBoundingClientRect().top -
      box.getBoundingClientRect().top +
      box.scrollTop +
      Math.floor(index / columns) * stride;
    const covered = toolbarRef.current?.offsetHeight ?? 0;
    if (top - covered < box.scrollTop) box.scrollTop = top - covered;
    else if (top + stride > box.scrollTop + box.clientHeight)
      box.scrollTop = top + stride - box.clientHeight;
  };
  const latest = useRef({ scrollToIndex, indexOf, props });
  useLayoutEffect(() => {
    latest.current = { scrollToIndex, indexOf, props };
  });

  // Coming back from a book or another screen: the same place, with the keyboard on the list. On
  // launch the keyboard starts on the current book, so Enter goes on reading.
  const scrolled = useRef(props.scrollTop ?? 0);
  const placed = useRef(false);
  useLayoutEffect(() => {
    if (!ready || !width || placed.current) return;
    placed.current = true;
    if (scrollRef.current && scrolled.current) scrollRef.current.scrollTop = scrolled.current;
    if (document.activeElement && document.activeElement !== document.body) return;
    const current = latest.current.props.selection.length
      ? null
      : scrollRef.current?.querySelector<HTMLElement>('[data-continue]');
    if (current) quietFocus(current);
    else listRef.current?.focus({ preventScroll: true });
  }, [ready, width]);
  useEffect(() => () => latest.current.props.onLeave?.(scrolled.current), []);

  const revealed = useRef(reveal);
  useEffect(() => {
    if (!reveal || revealed.current === reveal) return;
    revealed.current = reveal;
    const at = reveal.ids
      .map((id) => latest.current.indexOf.get(id))
      .filter((i) => i !== undefined);
    if (at.length) latest.current.scrollToIndex(Math.min(...at));
    if (document.activeElement === document.body) listRef.current?.focus({ preventScroll: true });
  }, [reveal]);

  useEffect(
    () =>
      installKeyRouter(window, {
        scopes: () => (overlays.any() ? [] : ['library']), // #13: Settings, dialogs, menus own the keys
        bindings: () => useSettings.getState().settings.keybindings,
        handle: (action, phase, event) => {
          if (phase === 'up') return true;
          // Keys that act on the selected books are the list's: on a button Enter presses the button.
          const target = event.target as Element | null;
          const onBooks =
            !target || target === document.body || !!listRef.current?.contains(target);
          switch (action) {
            case 'library.search':
              searchRef.current?.focus();
              searchRef.current?.select();
              return true;
            case 'library.viewGrid':
              onViewChange('grid');
              return true;
            case 'library.viewList':
              onViewChange('list');
              return true;
            case 'library.import':
              onAddBooks();
              return true;
            case 'library.open':
              if (!onBooks || !active || !selected.has(active.id)) return false;
              onOpen(active.id);
              return true;
            case 'library.remove':
              if (!onBooks || !chosen.length) return false;
              setRemoving(chosen);
              return true;
            case 'library.selectAll':
              onSelectionChange(shown.map((b) => b.id));
              return true;
            default:
              return false;
          }
        },
      }),
    [onViewChange, onAddBooks, active, onOpen, chosen, selected, onSelectionChange, shown],
  );

  const select = (id: string, extend: boolean) => {
    setCursor({ id, index: indexOf.get(id) ?? 0 });
    const from = extend && anchor.current ? indexOf.get(anchor.current) : undefined;
    const to = indexOf.get(id);
    if (from !== undefined && to !== undefined) {
      onSelectionChange(shown.slice(Math.min(from, to), Math.max(from, to) + 1).map((b) => b.id));
      return;
    }
    anchor.current = id;
    onSelectionChange([id]);
  };

  const openMenu = (
    ids: string[],
    x: number,
    y: number,
    from: HTMLElement | null,
    keyboard = false,
  ) => {
    menuFrom.current = from;
    setMenu({ open: true, x, y, ids, keyboard });
  };
  const openMenuFor = (id: string, x: number, y: number) => {
    if (!selected.has(id)) select(id, false);
    openMenu(selected.has(id) ? chosen : [id], x, y, listRef.current);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || !active) return;
    const chord = eventChord(e.nativeEvent);
    const bound = Object.entries(effectiveKeymap(useSettings.getState().settings.keybindings)).some(
      ([action, chords]) => /^(library|app|settings)\./.test(action) && chords.includes(chord),
    );
    if (bound) return; // the key router's
    const go = (to: number) => {
      e.preventDefault();
      const index = Math.max(0, Math.min(shown.length - 1, to));
      select(shown[index]!.id, e.shiftKey);
      scrollToIndex(index);
    };
    // With nothing selected the first press shows where the keyboard is.
    const step = (by: number) => go(chosen.length ? activeIndex + by : activeIndex);
    const page =
      Math.max(1, Math.floor(((scrollRef.current?.clientHeight ?? 0) - 80) / stride)) * columns;
    switch (e.key) {
      case 'ArrowRight':
        return view === 'grid' ? step(1) : undefined;
      case 'ArrowLeft':
        return view === 'grid' ? step(-1) : undefined;
      case 'ArrowDown':
        // From the row above a short last row, down goes to its last book.
        return step(Math.floor(activeIndex / columns) < rows - 1 ? columns : 0);
      case 'ArrowUp':
        return step(activeIndex >= columns ? -columns : 0);
      case 'PageDown':
        return step(page);
      case 'PageUp':
        return step(-page);
      case 'Home':
        go(0);
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
        return;
      case 'End':
        return go(shown.length - 1);
      case 'Escape':
        return onSelectionChange([]);
      case 'ContextMenu':
      case 'F10': {
        if ((e.key === 'F10' && !e.shiftKey) || !chosen.length) return;
        e.preventDefault();
        scrollToIndex(activeIndex);
        const r = document.getElementById(optionId(active.id))?.getBoundingClientRect();
        openMenu(chosen, (r?.left ?? 0) + 24, (r?.top ?? 0) + 24, listRef.current, true);
        return;
      }
    }
    // Typing goes to the next book whose title starts with it.
    if ([...e.key].length !== 1 || e.ctrlKey || e.altKey || e.metaKey) return;
    const { text, at } = typed.current;
    const again = e.timeStamp - at < 800 ? text : '';
    if (e.key === ' ' && !again) {
      e.preventDefault();
      return select(active.id, false);
    }
    e.preventDefault();
    const next = (again + e.key).toLocaleLowerCase();
    typed.current = { text: next, at: e.timeStamp };
    const start = activeIndex + (again ? 0 : 1);
    for (let i = 0; i < shown.length; i++) {
      const index = (start + i) % shown.length;
      if (shown[index]!.title.toLocaleLowerCase().startsWith(next)) {
        select(shown[index]!.id, false);
        return scrollToIndex(index);
      }
    }
  };

  const onListClick = (e: MouseEvent) => {
    const item = itemOf(e.target);
    if (!item) return onSelectionChange([]);
    const id = item.dataset.bookId!;
    const button = (e.target as Element).closest('[data-more]');
    if (button) {
      const r = button.getBoundingClientRect();
      openMenuFor(id, r.left, r.bottom + 4);
    } else if (e.ctrlKey) {
      anchor.current = id;
      setCursor({ id, index: indexOf.get(id) ?? 0 });
      onSelectionChange(selected.has(id) ? chosen.filter((s) => s !== id) : [...chosen, id]);
    } else select(id, e.shiftKey);
  };

  const byId = (id: string) => books.find((b) => b.id === id);
  const found = (ids: string[]) => ids.map(byId).filter((b): b is BookRecord => !!b);
  const menuItems = (): MenuEntry[] => {
    const targets = found(menu.ids);
    if (!targets.length) return [];
    const ids = targets.map((b) => b.id);
    const only = targets.length === 1 ? targets[0]! : null;
    const finished = targets.every(isFinished);
    const { onSetFinished, onEncoding, onChapterDetection } = props;
    const items: MenuEntry[] = [];
    if (only)
      items.push({
        label: 'Open',
        shortcut: shortcut('library.open'),
        onSelect: () => onOpen(only.id),
      });
    if (onSetFinished)
      items.push({
        label: `Mark ${only ? '' : `${bookNoun(targets)} `}as ${finished ? 'not finished' : 'finished'}`,
        onSelect: () => onSetFinished(ids, !finished),
      });
    if (only) items.push({ label: 'Details', onSelect: () => setDetails(only.id) });
    items.push({ type: 'separator' });
    if (only?.format === 'txt' && !only.fileMissing && onEncoding && onChapterDetection)
      items.push(
        { label: 'Text encoding…', onSelect: () => onEncoding(only.id) },
        { label: 'Chapter detection…', onSelect: () => onChapterDetection(only.id) },
        { type: 'separator' },
      );
    items.push({
      label: only ? 'Remove…' : `Remove ${bookNoun(targets)}…`,
      shortcut: shortcut('library.remove'),
      danger: true,
      onSelect: () => setRemoving(ids),
    });
    return items;
  };

  const onSort = (key: SortKey, next: SortDir) => {
    if (isContractSort(key)) props.onSortChange(key, next);
    else props.onColumnSortChange?.({ key, dir: next });
  };
  const narrowed = filter !== 'all' || formatFilter !== 'all';
  const kind = [
    filter === 'all' ? '' : PROGRESS_FILTERS.find((f) => f.value === filter)!.label.toLowerCase(),
    formatFilter === 'all' ? '' : formatFilter.toUpperCase(),
  ].filter(Boolean);
  const total = `${books.length.toLocaleString()} ${books.length === 1 ? 'book' : 'books'}`;
  const removingBooks = removing ? found(removing) : [];
  const detailsBook = details ? byId(details) : undefined;
  const searchKey = shortcut('library.search');

  const items = rendered.map((b, i) => {
    const index = first + i;
    const p = {
      book: b,
      url: coverUrl(b),
      index,
      count: shown.length,
      selected: selected.has(b.id),
      active: index === activeIndex,
      menu: menu.open && menu.ids.includes(b.id),
    };
    return view === 'grid' ? (
      <BookCard key={b.id} {...p} />
    ) : (
      <BookRow key={b.id} {...p} timeLeft={timeLeftMs?.[b.id]} />
    );
  });

  return (
    <div className={styles.screen}>
      <TitleBar
        title="Folio"
        actions={
          <>
            <Button variant="ghost" onClick={props.onStats}>
              Reading stats
            </Button>
            <IconButton label="Settings" action="settings.open" onClick={props.onSettings}>
              <SettingsIcon size={20} strokeWidth={1.5} />
            </IconButton>
          </>
        }
      />
      <main className={styles.main}>
        <div className={styles.header}>
          <h1 className={styles.heading}>Library</h1>
          <span className={styles.count} role="status">
            {!ready
              ? ''
              : shown.length === books.length
                ? total
                : `${shown.length.toLocaleString()} of ${total}`}
          </span>
          {ready && (
            <div className={styles.search}>
              <Search size={16} strokeWidth={1.5} className={styles.searchIcon} aria-hidden />
              <input
                ref={searchRef}
                type="search"
                className={styles.searchInput}
                placeholder="Search title or author"
                aria-label="Search title or author"
                aria-keyshortcuts={searchKey}
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Escape' && query) onQueryChange('');
                  else if (e.key === 'Escape' || e.key === 'ArrowDown' || e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation(); // Enter here goes to the results, it does not open one yet
                    if (active && !chosen.length) select(active.id, false);
                    listRef.current?.focus();
                  }
                }}
              />
              {searchKey ? <span className={styles.searchHint}>{searchKey}</span> : null}
            </div>
          )}
          {ready && (
            <Button
              variant="primary"
              onClick={onAddBooks}
              aria-keyshortcuts={shortcut('library.import')}
            >
              Add books
            </Button>
          )}
        </div>

        {props.libraryOffline && (
          <div className={styles.notice} role="status">
            <p>
              The library folder is unavailable, so books cannot be opened. Reconnect the drive it
              is on, or choose another folder.
            </p>
            <Button onClick={props.onSettings}>Settings</Button>
          </div>
        )}
        {importing && (
          <div className={styles.importing} role="status">
            <span>
              Adding {Math.min(importing.done + 1, importing.total).toLocaleString()} of{' '}
              {importing.total.toLocaleString()}…
            </span>
            <span className={styles.importBar}>
              <span
                style={{
                  width: `${importing.total ? (importing.done / importing.total) * 100 : 0}%`,
                }}
              />
            </span>
          </div>
        )}

        {status === 'loading' ? (
          <div className={styles.skeleton} role="status" aria-label="Loading your library…">
            {Array.from({ length: 24 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
        ) : status === 'error' ? (
          <section className={styles.message} role="alert">
            <h2>Your library could not be opened</h2>
            <p>{props.problem} Your books have not been changed.</p>
            <Button variant="primary" onClick={props.onRetry}>
              Try again
            </Button>
          </section>
        ) : empty ? (
          <section className={styles.message} aria-labelledby="lib-empty">
            <h2 id="lib-empty">Your library is empty</h2>
            <p>Drop EPUB or TXT files anywhere in this window, or choose them yourself.</p>
            <Button variant="primary" ref={quietFocusIfLost} onClick={onAddBooks}>
              Add books
            </Button>
          </section>
        ) : (
          <div
            ref={scrollRef}
            className={styles.scroll}
            onScroll={(e) => {
              scrolled.current = e.currentTarget.scrollTop;
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget || e.target === contentRef.current)
                onSelectionChange([]);
            }}
          >
            <div ref={contentRef} className={styles.content}>
              {!narrowed && !query && width > 0 && (
                <ContinueShelf
                  books={books}
                  width={width - 2 * CARD_PAD}
                  timeLeftMs={timeLeftMs}
                  coverUrl={coverUrl}
                  onOpen={onOpen}
                  onMenu={(id, x, y, from) => openMenu([id], x, y, from)}
                />
              )}
              <LibraryToolbar
                ref={toolbarRef}
                view={view}
                sort={sortKey}
                dir={dir}
                filter={filter}
                formatFilter={formatFilter}
                onViewChange={onViewChange}
                onSort={onSort}
                onFilterChange={props.onFilterChange}
                onFormatFilterChange={props.onFormatFilterChange}
              >
                {view === 'list' && shown.length > 0 && (
                  <ListHeader sort={sortKey} dir={dir} onSort={onSort} />
                )}
              </LibraryToolbar>
              {shown.length === 0 ? (
                <div className={styles.noMatch}>
                  <p>
                    No {[...kind, 'books'].join(' ')}
                    {query ? ` match “${query.trim()}”` : ''}.
                  </p>
                  {query ? <Button onClick={() => onQueryChange('')}>Clear search</Button> : null}
                  {narrowed ? (
                    <Button
                      onClick={() => {
                        props.onFilterChange('all');
                        props.onFormatFilterChange('all');
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : null}
                </div>
              ) : (
                <div
                  ref={listRef}
                  className={styles.list}
                  role="listbox"
                  aria-label="Books"
                  aria-multiselectable
                  aria-activedescendant={
                    active && activeIndex >= first && activeIndex < first + rendered.length
                      ? optionId(active.id)
                      : undefined
                  }
                  tabIndex={0}
                  style={{ height: rows * stride }}
                  onKeyDown={onKeyDown}
                  onMouseDown={(e) => {
                    // The ⋯ button is part of the item: the keyboard stays on the list.
                    if (!(e.target as Element).closest('[data-more]')) return;
                    e.preventDefault();
                    listRef.current?.focus({ preventScroll: true });
                  }}
                  onClick={onListClick}
                  onDoubleClick={(e) => {
                    const item = itemOf(e.target);
                    if (item && !(e.target as Element).closest('[data-more]'))
                      onOpen(item.dataset.bookId!);
                  }}
                  onContextMenu={(e) => {
                    const item = itemOf(e.target);
                    if (!item) return;
                    e.preventDefault();
                    openMenuFor(item.dataset.bookId!, e.clientX, e.clientY);
                  }}
                >
                  <div
                    role="presentation"
                    className={styles.window}
                    style={
                      view === 'grid'
                        ? {
                            top: firstRow * stride,
                            display: 'grid',
                            gap: GAP,
                            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                            gridAutoRows: grid.height,
                          }
                        : { top: firstRow * stride }
                    }
                  >
                    {items}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      <BookMenu
        open={menu.open}
        x={menu.x}
        y={menu.y}
        keyboard={menu.keyboard}
        items={menuItems()}
        onClose={() => setMenu((m) => ({ ...m, open: false }))}
        focusHome={() => (menuFrom.current?.isConnected ? menuFrom.current : listRef.current)}
      />
      {removingBooks.length > 0 && (
        <RemoveBooksDialog
          books={removingBooks}
          onClose={() => setRemoving(null)}
          onRemove={props.onRemove}
        />
      )}
      {detailsBook && (
        <BookDetailsDialog
          book={detailsBook}
          coverUrl={coverUrl(detailsBook)}
          timeLeft={timeLeftMs?.[detailsBook.id]}
          onClose={() => setDetails(null)}
          onOpen={() => onOpen(detailsBook.id)}
        />
      )}
    </div>
  );
}

/** The last book went and the list with it, or Folio just started: nothing else holds the focus. */
function quietFocusIfLost(el: HTMLElement | null) {
  if (el && document.activeElement === document.body) quietFocus(el);
}
