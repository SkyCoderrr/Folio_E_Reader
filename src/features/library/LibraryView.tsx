import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { Settings as SettingsIcon } from 'lucide-react';
import type { BookRecord, LibrarySort } from '@contract/types';
import { Button } from '../../ui/kit';
import type { MenuEntry } from '../../ui/Menu';
import { IconButton } from '../../ui/IconButton';
import { TitleBar } from '../../ui/TitleBar';
import { quietFocus } from '../../ui/quietFocus';
import { SearchField } from '../../ui/SearchField';
import { useKeepFocus } from '../../ui/useKeepFocus';
import { Tooltip } from '../../ui/Tooltip';
import { useShortcuts } from '../../ui/useShortcut';
import { useSettings } from '../../state/settingsStore';
import { here, useScreenKeys } from '../../state/navigation';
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
import { useVirtualRows, useWidth } from '../../ui/useVirtualRows';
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
  /** Books to scroll to, once: `onRevealed` drops it. */
  reveal?: { ids: string[]; asked?: boolean } | null;
  onRevealed?(): void;
  /** Where the list was left; restored when the library is shown again. */
  scrollTop?: number;
  importing: { done: number; total: number } | null;
  /** The book that takes a while to open: its card says so. */
  opening?: string | null;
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
  /** The highlights and notes of one book; null: of all. */
  onNotes?(bookId: string | null): void;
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

  // The keyboard's place: the last item touched, else the first selected. When that book has left
  // the list (removed, marked) the one that took its place; but a search, filter or order that does
  // not have it starts at its first.
  const listing = [query, filter, formatFilter, sortKey, dir].join('\n');
  const [cursor, setCursor] = useState<{ id: string; index: number; listing: string } | null>(null);
  if (cursor && cursor.listing !== listing)
    setCursor({ id: cursor.id, index: indexOf.get(cursor.id) ?? 0, listing });
  const cursorAt =
    cursor && (selected.has(cursor.id) || !chosen.length) ? indexOf.get(cursor.id) : undefined;
  const activeIndex =
    cursorAt ??
    (chosen.length
      ? shown.findIndex((b) => selected.has(b.id))
      : Math.max(0, Math.min(cursor?.index ?? 0, shown.length - 1)));
  const active = shown[activeIndex];

  const screenRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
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
  const openingSlowly = props.opening ?? null;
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

  /** The scroller, the part of it the sticky toolbar covers, and where an item's row starts in it. */
  const geometry = () => {
    const box = scrollRef.current;
    const list = listRef.current;
    if (!box || !list) return null;
    const start =
      list.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    return {
      box,
      covered: toolbarRef.current?.offsetHeight ?? 0,
      topOf: (index: number) => start + Math.floor(index / columns) * stride,
    };
  };
  /** Brings an item into the part of the list the sticky toolbar leaves free. */
  const scrollToIndex = (index: number) => {
    const g = geometry();
    if (!g) return;
    const { box, covered } = g;
    const top = g.topOf(index);
    if (top - covered < box.scrollTop) box.scrollTop = top - covered;
    else if (top + stride > box.scrollTop + box.clientHeight)
      box.scrollTop = top + stride - box.clientHeight;
  };
  /** Another search, filter or order: from its first row, or at the selected book it still has. */
  const scrollToStart = () => {
    const g = geometry();
    if (!g) return;
    g.box.scrollTop = Math.min(g.box.scrollTop, g.topOf(0) - g.covered);
    if (chosen.length) scrollToIndex(activeIndex);
  };
  // Grid and list have rows of different heights: the active book, or else the first one in view,
  // stays where it is in the window. At the top the window stays there, but not without the book
  // that was selected in it.
  const held = useRef<{ index: number; offset: number | null } | null>(null);
  const changeView = (next: 'grid' | 'list') => {
    const g = geometry();
    if (g && next !== view) {
      const { box, covered, topOf } = g;
      const inView = topOf(activeIndex) - box.scrollTop;
      const visible = inView + stride > covered && inView < box.clientHeight;
      const row = Math.max(0, Math.round((box.scrollTop + covered - topOf(0)) / stride));
      const index = visible ? activeIndex : Math.min(row * columns, shown.length - 1);
      if (box.scrollTop > 0) held.current = { index, offset: topOf(index) - box.scrollTop };
      else if (visible && chosen.length) held.current = { index, offset: null };
    }
    onViewChange(next);
  };
  const latest = useRef({ geometry, scrollToIndex, scrollToStart, changeView, indexOf, props });
  useLayoutEffect(() => {
    latest.current = { geometry, scrollToIndex, scrollToStart, changeView, indexOf, props };
  });
  const listed = useRef(listing);
  useLayoutEffect(() => {
    if (listed.current === listing) return;
    listed.current = listing;
    latest.current.scrollToStart();
  }, [listing]);
  useLayoutEffect(() => {
    const place = held.current;
    held.current = null;
    if (!place) return;
    const now = latest.current.geometry();
    if (now && place.offset !== null)
      now.box.scrollTop = now.topOf(place.index) - place.offset;
    latest.current.scrollToIndex(place.index);
  }, [view]);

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

  // Also what an import brought while another screen was in front.
  const laidOut = ready && width > 0;
  useEffect(() => {
    if (!reveal || !laidOut) return;
    anchor.current = null; // the selection is the import's now
    const at = reveal.ids
      .map((id) => latest.current.indexOf.get(id))
      .filter((i) => i !== undefined);
    if (at.length) latest.current.scrollToIndex(Math.min(...at));
    // They were added with the button: the keyboard goes on with them. Focus put elsewhere stays.
    const focused = document.activeElement;
    if (reveal.asked || !focused || focused === document.body || focused === addRef.current)
      listRef.current?.focus({ preventScroll: true });
    latest.current.props.onRevealed?.();
  }, [reveal, laidOut]);

  useKeepFocus(
    () =>
      listRef.current ?? screenRef.current?.querySelector<HTMLElement>('[data-focus-home] button'),
  );

  useEffect(
    () =>
      installKeyRouter(window, {
        scopes: () => (here() !== 'library' || overlays.any() ? [] : ['library']), // #13: dialogs and menus own the keys
        bindings: () => useSettings.getState().settings.keybindings,
        handle: (action, phase, event) => {
          if (phase === 'up') return true;
          // Keys that act on the selected books are the list's: on a button Enter presses the button.
          const target = event.target as Element | null;
          const onBooks =
            !target || target === document.body || !!listRef.current?.contains(target);
          switch (action) {
            case 'library.viewGrid':
              latest.current.changeView('grid');
              return true;
            case 'library.viewList':
              latest.current.changeView('list');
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
    [onAddBooks, active, onOpen, chosen, selected, onSelectionChange, shown],
  );

  useScreenKeys({
    search: () => {
      searchRef.current?.focus();
      searchRef.current?.select();
    },
    escape: () => {
      const inField = document.activeElement === searchRef.current;
      if (!inField && chosen.length) onSelectionChange([]);
      else if (query) onQueryChange('');
      else if (inField) listRef.current?.focus({ preventScroll: true });
      else return false;
      return true;
    },
  });

  const select = (id: string, extend: boolean) => {
    setCursor({ id, index: indexOf.get(id) ?? 0, listing });
    // Nothing was clicked here yet (back from a book, after an import): extend from the selection.
    if (extend && !indexOf.has(anchor.current ?? ''))
      anchor.current = active && selected.has(active.id) ? active.id : null;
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
    if (!item) return;
    const id = item.dataset.bookId!;
    const button = (e.target as Element).closest('[data-more]');
    if (button) {
      const r = button.getBoundingClientRect();
      openMenuFor(id, r.left, r.bottom + 4);
    } else if (e.ctrlKey) {
      anchor.current = id;
      setCursor({ id, index: indexOf.get(id) ?? 0, listing });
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
    const { onSetFinished, onEncoding, onChapterDetection, onNotes } = props;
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
    if (only && onNotes) items.push({ label: 'Highlights and notes', onSelect: () => onNotes(only.id) });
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
      opening: b.id === openingSlowly,
    };
    return view === 'grid' ? (
      <BookCard key={b.id} {...p} />
    ) : (
      <BookRow key={b.id} {...p} timeLeft={timeLeftMs?.[b.id]} />
    );
  });

  return (
    <div ref={screenRef} className={styles.screen}>
      <TitleBar
        title="Folio"
        actions={
          <>
            {props.onNotes && (
              <Tooltip label="Highlights and notes">
                <Button variant="ghost" onClick={() => props.onNotes?.(null)}>
                  Notes
                </Button>
              </Tooltip>
            )}
            <Button variant="ghost" onClick={props.onStats}>
              Reading stats
            </Button>
            <IconButton label="Settings" action="settings.open" onClick={props.onSettings}>
              <SettingsIcon size={20} strokeWidth={1.5} />
            </IconButton>
          </>
        }
      />
      <main
        className={styles.main}
        // All that is no control and no book is one empty background, as in Explorer.
        onClick={(e) => {
          const target = e.target as Element;
          if (e.currentTarget.contains(target) && !target.closest('button, input, [data-book-id]'))
            onSelectionChange([]);
        }}
      >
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
            <SearchField
              ref={searchRef}
              className={styles.search}
              label="Search title, author or file name"
              placeholder="Title, author or file name"
              hint={searchKey}
              value={query}
              onChange={onQueryChange}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || (e.key !== 'ArrowDown' && e.key !== 'Enter')) return;
                e.preventDefault();
                e.stopPropagation(); // Enter here goes to the results, it does not open one yet
                if (active) {
                  if (!chosen.length) select(active.id, false);
                  scrollToIndex(activeIndex);
                }
                listRef.current?.focus({ preventScroll: true });
              }}
            />
          )}
          {ready && (
            <Tooltip label="Add books" shortcut={shortcut('library.import')} align="end">
              <Button
                ref={addRef}
                variant="primary"
                onClick={onAddBooks}
                aria-keyshortcuts={shortcut('library.import')}
              >
                Add books
              </Button>
            </Tooltip>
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
          <section className={styles.message} role="alert" data-focus-home>
            <h2>Your library could not be opened</h2>
            <p>{props.problem} Your books have not been changed.</p>
            <Button variant="primary" onClick={props.onRetry}>
              Try again
            </Button>
          </section>
        ) : empty ? (
          <section className={styles.message} aria-labelledby="lib-empty" data-focus-home>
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
          >
            <div ref={contentRef} className={styles.content}>
              {!narrowed && !query && width > 0 && (
                <ContinueShelf
                  books={books}
                  width={width - 2 * CARD_PAD}
                  timeLeftMs={timeLeftMs}
                  coverUrl={coverUrl}
                  opening={openingSlowly}
                  onOpen={onOpen}
                  onMenu={(id, x, y, from, keyboard) => openMenu([id], x, y, from, keyboard)}
                />
              )}
              <LibraryToolbar
                ref={toolbarRef}
                view={view}
                sort={sortKey}
                dir={dir}
                filter={filter}
                formatFilter={formatFilter}
                onViewChange={changeView}
                onSort={onSort}
                onFilterChange={props.onFilterChange}
                onFormatFilterChange={props.onFormatFilterChange}
              >
                {view === 'list' && shown.length > 0 && (
                  <ListHeader sort={sortKey} dir={dir} onSort={onSort} />
                )}
              </LibraryToolbar>
              {shown.length === 0 ? (
                <div key="none" className={styles.noMatch} data-focus-home>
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
                // Its own key: the message must not reuse this element, or a focus on it goes unseen.
                <div
                  key="list"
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
      <div className={styles.spoken} role="status">
        {openingSlowly ? `Opening “${byId(openingSlowly)?.title ?? 'book'}”…` : ''}
      </div>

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
