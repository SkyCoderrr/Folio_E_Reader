import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown, ChevronRight, Trash2 } from 'lucide-react';
import type { TocItem } from '../../engine/book/BookSource';
import { moveInRows, rowFor, rowInView } from '../../ui/listKeys';
import { ListPlaces, useListPlace } from '../../ui/listPlaces';
import { Tooltip } from '../../ui/Tooltip';
import { useShortcut } from '../../ui/useShortcut';
import { useVirtualRows } from '../../ui/useVirtualRows';
import { bookPercent } from './bookPercent';
import type { SidebarMode } from './sidebarMode';
import { ancestorsOf, defaultExpanded, flattenToc, type TocReading, type TocRow, type TocSpan } from './tocModel';
import styles from './toc.module.css';

export interface BookmarkRowData {
  id: string;
  label: string;
  excerpt: string;
  progress: number; // 0..1
  createdAt: string;
}

export type SidebarTabId = 'contents' | 'bookmarks' | 'notes' | 'search';
const TAB_LABELS: Record<SidebarTabId, string> = { contents: 'Contents', bookmarks: 'Bookmarks', notes: 'Notes', search: 'Search' };

export interface TocSidebarProps {
  open: boolean;
  animate: boolean;
  tab: SidebarTabId;
  /** `byKey`: the arrows moved along the tabs, and the focus stays on them. */
  onTabChange: (tab: SidebarTabId, byKey?: boolean) => void;
  /** The Search tab's panel; it scrolls its own list. Without it there is no such tab. */
  search?: ReactNode;
  /** The Notes tab's panel, on the same terms. */
  notes?: ReactNode;
  toc: TocItem[];
  /** t24u: entry spans (chapter keys) and the reader's one current-chapter reading (#14). */
  spans: readonly TocSpan[];
  reading: TocReading;
  /** t29u: persisted chapterKeys of every chapter the reader has been in (visit memory). */
  readKeys?: ReadonlySet<string>;
  onNavigate: (href: string) => void;
  bookmarks: readonly BookmarkRowData[];
  onBookmarkOpen: (id: string) => void;
  onBookmarkDelete: (id: string) => void;
  /**
   * NAV-02.1: `overlay` (< 1280 px) floats over the text; `push` (>= 1280 px) expects the host to
   * shift the text column by `--sidebar-width` (300 px, defined in tokens.css). Default: overlay.
   */
  mode?: SidebarMode;
  /** Changes each time the keyboard opened the sidebar: focus moves to the current row (0 = never). */
  focusStamp?: number;
}

const DAY_MS = 86_400_000;
/** NAV-05.2: relative for the first 7 days, absolute date afterwards. */
export function bookmarkDate(iso: string, now: number = Date.now(), locale?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const age = now - d.getTime();
  if (age <= 7 * DAY_MS) {
    const f = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (age < 60_000) return 'Just now';
    if (age < 3_600_000) return f.format(-Math.floor(age / 60_000), 'minute');
    if (age < DAY_MS) return f.format(-Math.floor(age / 3_600_000), 'hour');
    return f.format(-Math.floor(age / DAY_MS), 'day');
  }
  return d.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
}

const exactDate = (iso: string): string | undefined => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d.toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });
};

/** Memoised; its tab content is rendered only while open (N3). Escape: the overlay store (#13). */
export const TocSidebar = memo(function TocSidebar(p: TocSidebarProps) {
  const { open, tab, focusStamp = 0 } = p;
  const root = useRef<HTMLElement>(null);
  const [places] = useState(() => new Map());
  const tabs = (Object.keys(TAB_LABELS) as SidebarTabId[]).filter((t) => (t !== 'search' && t !== 'notes') || p[t] !== undefined);
  useEffect(() => {
    if (!focusStamp) return;
    const panel = root.current?.querySelector('[role="tabpanel"]');
    const rows = panel?.querySelectorAll<HTMLElement>('[role="treeitem"][tabindex="0"], li > button:first-child');
    (
      rowInView([...(rows ?? [])]) ?? root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    )?.focus();
  }, [focusStamp]);
  return (
    <aside
      ref={root}
      className={styles.sidebar}
      data-reader-sidebar=""
      data-open={open}
      data-animate={p.animate}
      data-mode={p.mode ?? 'overlay'}
      aria-label="Contents"
      aria-hidden={!open}
      inert={!open}
    >
      <div className={styles.tabs} role="tablist" aria-label="Sidebar">
        {tabs.map((t, i) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`toc-tab-${t}`}
            aria-selected={tab === t}
            aria-controls={`toc-panel-${t}`}
            tabIndex={tab === t ? 0 : -1}
            className={styles.tab}
            onClick={() => p.onTabChange(t)}
            onKeyDown={(e) => {
              if (e.altKey || e.ctrlKey || e.metaKey) return; // Alt and an arrow go back and forward in the book
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                const other = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]!;
                p.onTabChange(other, true);
                requestAnimationFrame(() => document.getElementById(`toc-tab-${other}`)?.focus());
              }
            }}
          >
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>
      <div
        className={styles.panel}
        role="tabpanel"
        id={`toc-panel-${tab}`}
        aria-labelledby={`toc-tab-${tab}`}
      >
        <ListPlaces.Provider value={places}>
          {!open ? null : tab === 'contents' ? (
            <Contents {...p} />
          ) : tab === 'bookmarks' ? (
            <Bookmarks {...p} />
          ) : (
            p[tab]
          )}
        </ListPlaces.Provider>
      </div>
    </aside>
  );
});

function reveal(key: string | null, base: Set<string>): Set<string> {
  const anc = ancestorsOf(key);
  return anc.every((k) => base.has(k)) ? base : new Set([...base, ...anc]);
}

function showCurrent(tree: HTMLElement | null, block: 'center' | 'nearest'): void {
  tree?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView?.({ block });
}

const NO_KEYS: ReadonlySet<string> = new Set();

/** From here on only the rows near the view are in the page, and labels keep to one line. */
const LONG_TOC = 200;
/** Height of a one-line row and the gap below it (toc.module.css: .item, .tree). */
const ROW_STRIDE_PX = 33;
const ROW_OVERSCAN = 20;

/**
 * The rows to draw: all of them, or in a long list those near the view. The current row and the one
 * with the focus are always there, so scrolling away from them loses neither the focus nor the way
 * back to it.
 */
function useTocRows(
  rows: readonly TocRow[],
  scroller: RefObject<HTMLElement | null>,
  tree: RefObject<HTMLElement | null>,
  keep: readonly (string | null)[],
): { long: boolean; drawn: { row: TocRow; index: number }[] } {
  const long = rows.length > LONG_TOC;
  // A short list is drawn whole: with endless rows nothing changes while it is scrolled.
  const stride = long ? ROW_STRIDE_PX : Infinity;
  const [first, end] = useVirtualRows(scroller, tree, rows.length, stride, ROW_OVERSCAN);
  const drawn: { row: TocRow; index: number }[] = [];
  rows.forEach((row, index) => {
    if (!long || (index >= first && index < end) || keep.includes(row.key)) drawn.push({ row, index });
  });
  return { long, drawn };
}

function Contents({
  toc,
  spans,
  reading,
  readKeys = NO_KEYS,
  onNavigate,
}: TocSidebarProps) {
  const chapterKeys = useMemo(() => new Map(spans.map((sp) => [sp.key, sp.chapterKey])), [spans]);
  // By its key, not its address: a part often leads to the same place as its first chapter.
  const reached = reading.currentKey;
  // The list is opened at the current chapter, as soon as that is known; the parts around it are
  // unfolded then. From there on it is the reader's: nothing in it opens or moves by itself.
  const openList = (set: Set<string>) => ({ toc, at: reading.unsure ? undefined : reached, set: reveal(reached, set) });
  const [exp, setExp] = useState(() => openList(defaultExpanded(toc)));
  const [active, setActive] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);

  let list = exp;
  if (exp.toc !== toc) list = openList(defaultExpanded(toc));
  else if (exp.at === undefined && !reading.unsure) list = openList(exp.set);
  if (list !== exp) setExp(list);
  const { at: openedAt, set: expanded } = list;
  const setExpanded = (fn: (s: Set<string>) => Set<string>) =>
    setExp((e) => ({ ...e, set: fn(e.set) }));

  const rows = useMemo(() => flattenToc(toc, expanded), [toc, expanded]);
  // t32u: while the entries of the reader's section cannot be told apart yet (fragment offsets still
  // being measured) no row is current: the section-level href would name the wrong chapter.
  // In a part that is folded up, the row that stands for it is.
  const currentKey =
    reached && ([...ancestorsOf(reached), reached].findLast((key) => rows.some((r) => r.key === key)) ?? null);
  const focusKey =
    active && rows.some((r) => r.key === active) ? active : (currentKey ?? rows[0]?.key ?? null);

  const { long, drawn } = useTocRows(rows, scroller, treeRef, [currentKey, focusKey]);

  // Before the view is measured for a long list, so that its first picture is already the right part.
  useLayoutEffect(() => {
    if (openedAt) showCurrent(treeRef.current, 'center');
  }, [toc, openedAt]);
  // Afterwards the rows stay under the pointer; only a current one that is out of sight is fetched.
  useLayoutEffect(() => {
    showCurrent(treeRef.current, 'nearest');
  }, [currentKey]);

  if (!toc.length) {
    return (
      <div className={styles.empty}>
        <p className={styles.emptyTitle}>No table of contents</p>
        <p className={styles.emptyHint}>This book does not define chapters.</p>
      </div>
    );
  }

  const focusRow = (key: string) => {
    flushSync(() => setActive(key)); // in a long list the row is drawn only now
    treeRef.current?.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus();
  };
  const toggle = (key: string, on: boolean) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });

  // An entry can lead nowhere in the text (a dead link, or a heading over none of the chapters there).
  const leadsNowhere = (key: string) => chapterKeys.get(key) === null;
  const choose = (row: TocRow) => {
    if (!leadsNowhere(row.key)) onNavigate(row.href);
    else if (row.hasChildren) toggle(row.key, !expanded.has(row.key));
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = rows.findIndex((r) => r.key === focusKey);
    const row = rows[i];
    if (!row || e.ctrlKey || e.altKey || e.metaKey) return;
    const to = rowFor(e, i, rows.length);
    if (to !== null) {
      e.preventDefault();
      if (rows[to]) focusRow(rows[to].key);
      return;
    }
    const isOpen = expanded.has(row.key);
    switch (e.key) {
      case 'ArrowRight':
        if (row.hasChildren && !isOpen) toggle(row.key, true);
        else if (row.hasChildren && rows[i + 1]) focusRow(rows[i + 1].key);
        break;
      case 'ArrowLeft':
        if (row.hasChildren && isOpen) toggle(row.key, false);
        else if (row.parent) focusRow(row.parent);
        break;
      case 'Enter':
      case ' ':
        choose(row);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  return (
    <div ref={scroller} className={styles.scroller}>
      <div
        ref={treeRef}
        className={styles.tree}
        role="tree"
        aria-label="Table of contents"
        onKeyDown={onKey}
        data-long={long || undefined}
        style={long ? { height: rows.length * ROW_STRIDE_PX } : undefined}
      >
        {drawn.map(({ row: r, index }) => {
          const isOpen = expanded.has(r.key);
          const isCur = r.key === currentKey;
          // t29u: every visited chapter except the last-read one is muted; the % belongs to the last-read one only
          const ck = chapterKeys.get(r.key);
          const isRead = !isCur && !!ck && readKeys.has(ck);
          const dead = leadsNowhere(r.key);
          return (
            <div
              key={r.key}
              data-key={r.key}
              role="treeitem"
              aria-level={r.level}
              aria-posinset={r.position}
              aria-setsize={r.siblings}
              aria-expanded={r.hasChildren ? isOpen : undefined}
              aria-current={isCur ? 'true' : undefined}
              aria-selected={isCur}
              aria-disabled={(dead && !r.hasChildren) || undefined}
              tabIndex={r.key === focusKey ? 0 : -1}
              className={styles.item}
              data-current={isCur}
              data-read={isRead}
              style={{
                paddingInlineStart: `calc(var(--space-2) + ${(r.level - 1) * 16}px)`,
                ...(long && { top: index * ROW_STRIDE_PX }),
              }}
              onClick={() => {
                setActive(r.key);
                choose(r);
              }}
              onFocus={() => setActive(r.key)}
            >
              {r.hasChildren ? (
                <span
                  className={styles.chevron}
                  aria-hidden="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggle(r.key, !isOpen);
                  }}
                >
                  {isOpen ? (
                    <ChevronDown size={16} strokeWidth={1.5} />
                  ) : (
                    <ChevronRight size={16} strokeWidth={1.5} />
                  )}
                </span>
              ) : (
                <span className={styles.chevronGap} aria-hidden="true" />
              )}
              {isCur && <span className={styles.dot} aria-hidden="true" />}
              <span className={styles.label} title={dead ? `${r.label}\nLeads nowhere in the text` : r.label}>
                {r.label}
              </span>
              {isCur && reading.currentKey === r.key && reading.percent !== null && (
                <span className={styles.pct} title="Progress in this chapter">
                  {reading.percent}%
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const bookmarksIn = (list: HTMLElement | null) => [
  ...(list?.querySelectorAll<HTMLElement>('li > button:first-child') ?? []),
];

function Bookmarks({ bookmarks, onBookmarkOpen, onBookmarkDelete }: TocSidebarProps) {
  const addKey = useShortcut('bookmark.toggle');
  const list = useListPlace<HTMLUListElement>({ name: 'bookmarks', of: bookmarks.length ? 'some' : 'none' });
  // A deleted row takes the focus with it: it goes to the row that took its place, else the last
  // one, else the tab, so deleting several in a row needs no way back from the top of the page.
  const deleted = useRef<number | null>(null);
  useEffect(() => {
    const index = deleted.current;
    if (index === null) return;
    deleted.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return; // focus is somewhere on purpose
    const rows = bookmarksIn(list.current);
    (rows[Math.min(index, rows.length - 1)] ?? document.getElementById('toc-tab-bookmarks'))?.focus();
  }, [list, bookmarks]);
  const remove = (id: string, index: number, keyboard: boolean) => {
    if (keyboard) deleted.current = index;
    onBookmarkDelete(id);
  };
  if (!bookmarks.length) {
    return (
      <div className={styles.empty}>
        <p className={styles.emptyTitle}>No bookmarks yet</p>
        <p className={styles.emptyHint}>{addKey ? `Press ${addKey}` : 'Use the bookmark button'} to mark the page you are on.</p>
      </div>
    );
  }
  return (
    <ul
      ref={list}
      className={`${styles.scroller} ${styles.bmList}`}
      aria-label="Bookmarks"
      onKeyDown={(e) => void moveInRows(e, bookmarksIn(list.current))}
    >
      {bookmarks.map((b, i) => (
        <li key={b.id} className={styles.bmRow}>
          <button
            type="button"
            className={styles.bmMain}
            data-bookmark-row={b.id}
            onClick={() => onBookmarkOpen(b.id)}
            onKeyDown={(e) => {
              if (e.key === 'Delete') {
                e.preventDefault();
                remove(b.id, i, true);
              }
            }}
          >
            <span className={styles.bmHead}>
              <span className={styles.bmLabel}>{b.label}</span>
              <span className={styles.bmPct}>{bookPercent(b.progress)}</span>
            </span>
            {b.excerpt ? <span className={styles.bmExcerpt}>{b.excerpt}</span> : null}
            <time className={styles.bmDate} dateTime={b.createdAt} title={exactDate(b.createdAt)}>
              {bookmarkDate(b.createdAt)}
            </time>
          </button>
          <Tooltip label="Remove">
            <button
              type="button"
              className={styles.bmDelete}
              aria-label={`Remove bookmark: ${b.label}`}
              onClick={(e) => remove(b.id, i, e.detail === 0)}
            >
              <Trash2 size={16} strokeWidth={1.5} />
            </button>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}
