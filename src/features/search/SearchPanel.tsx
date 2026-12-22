import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, Search, X } from 'lucide-react';
import type { SearchHit } from '../../engine/search';
import { Button } from '../../ui/Button';
import type { SearchGroup, SearchState } from './searchController';
import { count, statusText } from './searchStatus';
import styles from './search.module.css';

export interface SearchPanelProps {
  state: SearchState;
  onQueryChange: (query: string) => void;
  onOpen: (hit: SearchHit) => void;
  /** Next (1) or previous (-1) match. */
  onStep: (dir: 1 | -1) => void;
  /** Escape in the field. */
  onClose?: () => void;
  onRetry?: () => void;
  /** Lists the matches after (1) or before (-1) the listed ones: SearchController.showMore. */
  onShowMore?: (dir: 1 | -1) => void;
  /** Focuses and selects the field whenever it changes (Ctrl+F pressed again); 0 = leave focus. */
  focusStamp?: number;
}

const PAGE_ROWS = 120;
/** The groups cut to `max` matches; untouched groups keep their identity (memo). */
function firstRows(groups: readonly SearchGroup[], max: number): readonly SearchGroup[] {
  const out: SearchGroup[] = [];
  let left = max;
  for (const g of groups) {
    if (left <= 0) break;
    out.push(g.hits.length <= left ? g : { ...g, hits: g.hits.slice(0, left) });
    left -= g.hits.length;
  }
  return out;
}

/** Search in the open book. Fills its container (the reader sidebar) and scrolls its own list. */
export function SearchPanel({
  state,
  onQueryChange,
  onOpen,
  onStep,
  onClose,
  onRetry,
  onShowMore,
  focusStamp = 0,
}: SearchPanelProps) {
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { query, status, active } = state;
  const activeId = active?.id ?? null;

  // Rows are added as the list is scrolled: a common word has a thousand of them.
  const { listedFrom, listedCount } = state;
  const [rows, setRows] = useState({ query, listedFrom, max: PAGE_ROWS });
  const max = Math.max(
    rows.query === query && rows.listedFrom === listedFrom ? rows.max : PAGE_ROWS,
    state.activeIndex < listedFrom + listedCount
      ? state.activeIndex - listedFrom + PAGE_ROWS / 2
      : 0,
  );
  const groups = firstRows(state.groups, max);
  const more = () => {
    if (max < listedCount) setRows({ query, listedFrom, max: max + PAGE_ROWS });
  };
  // Matches before and after the listed ones (a common word has more than the list holds).
  const earlier = listedFrom > 0;
  const later = listedFrom + listedCount < state.count;

  // The button that asked for another part of the list may be gone with it: its first row is next.
  const asked = useRef(false);
  const showMore = (dir: 1 | -1) => {
    asked.current = true;
    onShowMore?.(dir);
  };
  useEffect(() => {
    if (!asked.current) return;
    asked.current = false;
    if (list.current) list.current.scrollTop = 0;
    list.current?.querySelector<HTMLElement>('[data-hit]')?.focus();
  }, [listedFrom]);

  useEffect(() => {
    if (!focusStamp) return;
    field.current?.focus();
    field.current?.select();
  }, [focusStamp]);

  useEffect(() => {
    if (activeId) row(list.current, activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  const focusRow = (from: Element | null, to: 'next' | 'prev' | 'first' | 'last') => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-hit]') ?? [])];
    const i = rows.indexOf(from as HTMLElement);
    const at = to === 'first' ? 0 : to === 'last' ? rows.length - 1 : to === 'next' ? i + 1 : i - 1;
    if (at < 0) field.current?.focus();
    else rows[Math.min(at, rows.length - 1)]?.focus();
    if (at >= rows.length - 1) more();
  };

  const onFieldKey = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return; // Enter and arrows belong to the input method
    if (e.key === 'Enter') onStep(e.shiftKey ? -1 : 1);
    else if (e.key === 'ArrowDown') {
      const current = activeId && row(list.current, activeId);
      if (current) current.focus();
      else focusRow(null, 'first');
    } else if (e.key === 'Escape' && onClose) onClose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onListKey = (e: KeyboardEvent) => {
    const to = ({ ArrowDown: 'next', ArrowUp: 'prev', Home: 'first', End: 'last' } as const)[e.key];
    if (!to) return;
    e.preventDefault();
    focusRow((e.target as Element).closest('[data-hit]'), to);
  };

  const canStep = state.count > 0 && (status === 'searching' || status === 'done');
  const empty = status === 'done' && !state.count;
  return (
    <section
      className={styles.panel}
      aria-label="Search in this book"
      onKeyDown={(e) => {
        if (e.key !== 'F3') return;
        e.preventDefault();
        onStep(e.shiftKey ? -1 : 1);
      }}
    >
      <div className={styles.head}>
        <div className={styles.field}>
          <Search size={16} strokeWidth={1.5} className={styles.fieldIcon} aria-hidden />
          <input
            ref={field}
            type="text"
            role="searchbox"
            className={styles.input}
            placeholder="Search in this book"
            aria-label="Search in this book"
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={onFieldKey}
          />
          {query && (
            <button
              type="button"
              className={styles.icon}
              aria-label="Clear search"
              title="Clear"
              onClick={() => {
                onQueryChange('');
                field.current?.focus();
              }}
            >
              <X size={16} strokeWidth={1.5} aria-hidden />
            </button>
          )}
        </div>
        {status !== 'idle' && (
          <div className={styles.bar}>
            <span className={styles.status} role="status">
              {statusText(state)}
            </span>
            <button
              type="button"
              className={styles.icon}
              aria-label="Previous match"
              title="Previous match (Shift+Enter)"
              disabled={!canStep}
              onClick={() => onStep(-1)}
            >
              <ArrowUp size={16} strokeWidth={1.5} aria-hidden />
            </button>
            <button
              type="button"
              className={styles.icon}
              aria-label="Next match"
              title="Next match (Enter)"
              disabled={!canStep}
              onClick={() => onStep(1)}
            >
              <ArrowDown size={16} strokeWidth={1.5} aria-hidden />
            </button>
          </div>
        )}
        <div className={styles.progress} data-on={status === 'searching'} aria-hidden>
          <span style={{ transform: `scaleX(${state.progress})` }} />
        </div>
      </div>
      <div
        ref={list}
        className={styles.list}
        onKeyDown={onListKey}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollTop + el.clientHeight > el.scrollHeight - 800) more();
        }}
        aria-busy={status === 'searching'}
      >
        {status === 'idle' && (
          <div className={styles.empty}>
            <p className={styles.emptyTitle}>Find a word or phrase</p>
            <p>Capital letters and accents make no difference.</p>
            <p className={styles.keys}>Enter or F3 goes to the next match, with Shift to the one before.</p>
          </div>
        )}
        {empty && (
          <div className={styles.empty}>
            <p className={styles.emptyTitle}>No matches for “{query.trim()}”</p>
            <p>
              {state.failed
                ? 'Part of this book could not be read.'
                : 'Check the spelling or try fewer words.'}
            </p>
          </div>
        )}
        {earlier && (
          <div className={styles.note}>
            <Button onClick={() => showMore(-1)}>Show earlier matches</Button>
          </div>
        )}
        {groups.map((g, i) => (
          <Group
            key={g.key}
            group={g}
            total={state.groups[i]!.hits.length}
            // The chapter goes on outside the list: its number is not the whole of it.
            cut={(earlier && i === 0) || (later && i === state.groups.length - 1)}
            activeId={activeId}
            onOpen={onOpen}
          />
        ))}
        {later && status === 'done' && max >= listedCount && (
          <div className={styles.note}>
            <p>
              Matches {count(listedFrom + 1)} to {count(listedFrom + listedCount)} of{' '}
              {count(state.count)}
            </p>
            <Button onClick={() => showMore(1)}>Show later matches</Button>
          </div>
        )}
        {status === 'done' && state.failed > 0 && (
          <div className={styles.note} role="alert">
            <p>
              {state.failed === 1 ? 'One section' : `${count(state.failed)} sections`} of this book
              could not be searched.
            </p>
            {onRetry && <Button onClick={onRetry}>Try again</Button>}
          </div>
        )}
      </div>
    </section>
  );
}

const row = (list: HTMLElement | null, id: string) =>
  list?.querySelector<HTMLElement>(`[data-hit="${id}"]`);

/** Memoised by group: opening a match or finding more renders only the groups that change. */
const Group = memo(
  function Group({
    group,
    total,
    cut,
    activeId,
    onOpen,
  }: {
    group: SearchGroup;
    total: number;
    cut: boolean;
    activeId: string | null;
    onOpen: (hit: SearchHit) => void;
  }) {
    const title = group.chapter ?? `Section ${group.hits[0]!.locator.sectionIndex + 1}`;
    return (
      <section aria-label={title}>
        <h3 className={styles.groupHead} title={title}>
          <span className={styles.groupTitle}>{title}</span>
          <span className={styles.groupCount}>{cut ? `${total}+` : total}</span>
        </h3>
        <ul className={styles.hits}>
          {group.hits.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                data-hit={h.id}
                className={styles.hit}
                aria-current={h.id === activeId ? 'true' : undefined}
                onClick={() => onOpen(h)}
              >
                <span className={styles.excerpt} dir="auto">
                  {h.excerpt.before}
                  <mark className={styles.match}>{h.excerpt.match}</mark>
                  {h.excerpt.after}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  },
  (a, b) =>
    a.group === b.group &&
    a.total === b.total &&
    a.cut === b.cut &&
    a.onOpen === b.onOpen &&
    (a.activeId === b.activeId ||
      !b.group.hits.some((h) => h.id === a.activeId || h.id === b.activeId)),
);
