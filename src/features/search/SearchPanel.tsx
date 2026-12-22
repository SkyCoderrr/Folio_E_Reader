import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, PanelRight, Search, X } from 'lucide-react';
import type { SearchHit } from '../../engine/search';
import { Button } from '../../ui/Button';
import { Segmented } from '../../ui/Segmented';
import { bookPercent } from '../toc/bookPercent';
import type { SearchGroup, SearchState } from './searchController';
import { count, earlierLabel, emptyText, idleHint, statusText } from './searchStatus';
import styles from './search.module.css';

export type SearchScope = 'book' | 'earlier';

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
  /** Chooses between the whole book and what comes before the page. Without it there is no choice. */
  onScopeChange?: (scope: SearchScope) => void;
  /** Keeps a match in view beside the page. */
  onKeep?: (hit: SearchHit) => void;
  /** Asked for the menu of a match, by the pointer or the menu key. */
  onHitMenu?: (hit: SearchHit, at: { x: number; y: number }, row: HTMLElement) => void;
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
  onScopeChange,
  onKeep,
  onHitMenu,
  focusStamp = 0,
}: SearchPanelProps) {
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { query, status, active, earlier: scoped } = state;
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
  const empty = status === 'done' && !state.count ? emptyText(state) : null;
  // Enter goes on through the book, or further back from the page.
  const [previous, next] = scoped
    ? ['Later mention', 'Earlier mention']
    : ['Previous match', 'Next match'];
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
        {onScopeChange && (
          <div className={styles.scope}>
            <Segmented
              label="Search in"
              fill
              value={scoped ? 'earlier' : 'book'}
              options={[
                { value: 'book', label: 'Whole book' },
                { value: 'earlier', label: earlierLabel(state) },
              ]}
              onChange={onScopeChange}
            />
          </div>
        )}
        {status !== 'idle' && (
          <div className={styles.bar}>
            <span className={styles.status} role="status">
              {statusText(state)}
            </span>
            <button
              type="button"
              className={styles.icon}
              aria-label={previous}
              title={`${previous} (Shift+Enter)`}
              disabled={!canStep}
              onClick={() => onStep(-1)}
            >
              <ArrowUp size={16} strokeWidth={1.5} aria-hidden />
            </button>
            <button
              type="button"
              className={styles.icon}
              aria-label={next}
              title={`${next} (Enter)`}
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
            <p>{idleHint(state)}</p>
            {!state.earlier && (
              <p className={styles.keys}>Enter or F3 goes to the next match, with Shift to the one before.</p>
            )}
          </div>
        )}
        {empty && (
          <div className={styles.empty}>
            <p className={styles.emptyTitle}>{empty.title}</p>
            <p>{empty.hint}</p>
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
            sure={!state.failed}
            onOpen={onOpen}
            onKeep={onKeep}
            onHitMenu={onHitMenu}
          />
        ))}
        {later && status === 'done' && max >= listedCount && (
          <div className={styles.note}>
            <p>
              Matches {count(listedFrom + 1)} to {count(listedFrom + listedCount)} of{' '}
              {count(state.count)}
            </p>
            <Button onClick={() => showMore(1)}>
              {scoped ? 'Show older mentions' : 'Show later matches'}
            </Button>
          </div>
        )}
        {status === 'done' && state.failed > 0 && (
          <div className={styles.note} role="alert">
            <p>
              {state.failed === 1 ? 'One section' : `${count(state.failed)} sections`} of{' '}
              {scoped ? 'the earlier text' : 'this book'} could not be searched.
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

interface GroupProps {
  group: SearchGroup;
  total: number;
  cut: boolean;
  /** Every section was read: the first match is the first appearance. */
  sure: boolean;
  activeId: string | null;
  onOpen: (hit: SearchHit) => void;
  onKeep: SearchPanelProps['onKeep'];
  onHitMenu: SearchPanelProps['onHitMenu'];
}

/** Memoised by group: opening a match or finding more renders only the groups that change. */
const Group = memo(
  function Group({ group, total, cut, sure, activeId, onOpen, onKeep, onHitMenu }: GroupProps) {
    const { role } = group;
    const hit = group.hits[0];
    const title = group.chapter ?? (hit ? `Section ${hit.locator.sectionIndex + 1}` : '');
    const name = role === 'latest' ? 'Latest' : sure ? 'First appearance' : 'Earliest found';
    return (
      <section aria-label={role ? name : title} data-role={role}>
        {role ? (
          <h3 className={styles.mention}>
            <span className={styles.mentionName}>{name}</span>
            {hit && <span className={styles.groupCount}>{bookPercent(hit.locator.progress)}</span>}
            <span className={styles.mentionChapter} title={title}>
              {title}
            </span>
          </h3>
        ) : (
          <h3 className={styles.groupHead} title={title}>
            <span className={styles.groupTitle}>{title}</span>
            <span className={styles.groupCount}>{cut ? `${total}+` : total}</span>
          </h3>
        )}
        {hit ? (
          <ul className={styles.hits}>
            {group.hits.map((h) => (
              <li key={h.id} className={styles.row}>
                <button
                  type="button"
                  data-hit={h.id}
                  className={styles.hit}
                  aria-current={h.id === activeId ? 'true' : undefined}
                  onClick={() => onOpen(h)}
                  onContextMenu={
                    onHitMenu &&
                    ((e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const row = e.currentTarget;
                      const box = row.getBoundingClientRect();
                      const byKey = e.button < 0 || (!e.clientX && !e.clientY);
                      onHitMenu(
                        h,
                        byKey
                          ? { x: box.left + 12, y: box.bottom }
                          : { x: e.clientX, y: e.clientY },
                        row,
                      );
                    })
                  }
                >
                  <span className={styles.excerpt} dir="auto">
                    {h.excerpt.before}
                    <mark className={styles.match}>{h.excerpt.match}</mark>
                    {h.excerpt.after}
                  </span>
                </button>
                {onKeep && (
                  <button
                    type="button"
                    className={styles.keep}
                    aria-label="Keep beside the page"
                    title="Keep beside the page"
                    onClick={() => onKeep(h)}
                  >
                    <PanelRight size={16} strokeWidth={1.5} aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.looking}>Looking further back…</p>
        )}
      </section>
    );
  },
  (a, b) =>
    a.group === b.group &&
    a.total === b.total &&
    a.cut === b.cut &&
    a.sure === b.sure &&
    a.onOpen === b.onOpen &&
    a.onKeep === b.onKeep &&
    a.onHitMenu === b.onHitMenu &&
    (a.activeId === b.activeId ||
      !b.group.hits.some((h) => h.id === a.activeId || h.id === b.activeId)),
);
