import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { NotebookPen, Pencil, Trash2 } from 'lucide-react';
import { ANNOTATION_COLORS, type Annotation } from '@contract/types';
import { quietFocus } from '../../ui/quietFocus';
import { SearchField } from '../../ui/SearchField';
import { bookPercent } from '../toc/bookPercent';
import { OpeningMark } from '../library/OpeningMark';
import { COLOR_NAMES, type NoteFilter } from './noteText';
import styles from './notes.module.css';

export interface NoteActions {
  onOpen(row: Annotation): void;
  onEdit(row: Annotation, from: HTMLElement): void;
  onRemove(row: Annotation): void;
}
interface RowProps extends NoteActions {
  /** All of a long passage or note is shown. */
  whole: boolean;
  onWhole(id: string, whole: boolean): void;
  /** Of the list: another width breaks the lines in other places. */
  width: number;
  row: Annotation;
  current: boolean;
  /** Its place in the text is not known: it can be read, edited and removed, but not gone to. */
  lost: boolean;
  /** Its book takes a while to open. */
  opening: boolean;
}

/** A passage with its colour, its note and its place. */
const Row = memo(function Row({
  row,
  current,
  lost,
  opening,
  whole,
  width,
  onOpen,
  onEdit,
  onRemove,
  onWhole,
}: RowProps) {
  const main = useRef<HTMLButtonElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    if (whole) return; // it was cut, and says so until it is again
    const texts = [...main.current!.querySelectorAll('[data-cut]')];
    setCut(texts.some((el) => el.scrollHeight > el.clientHeight + 1));
  }, [row.quote, row.note, whole, width]);
  const color = COLOR_NAMES[row.color];
  const kind = row.note ? 'highlight and note' : 'highlight';
  return (
    <li
      className={styles.row}
      data-note-color={row.color}
      data-whole={whole ? '' : undefined}
      onKeyDown={(e) => {
        if (e.key !== (whole ? 'ArrowLeft' : 'ArrowRight') || !cut || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        onWhole(row.id, !whole);
      }}
    >
      <button
        ref={main}
        type="button"
        className={styles.main}
        data-note-row={row.id}
        aria-current={current ? 'true' : undefined}
        aria-disabled={lost || undefined}
        aria-busy={opening || undefined}
        onClick={() => !lost && onOpen(row)}
      >
        <span className={styles.bar} title={color} aria-hidden />
        <span className={styles.quote} dir="auto" data-cut="">
          {row.quote}
        </span>
        {row.note && (
          <span className={styles.note} dir="auto">
            <NotebookPen size={14} strokeWidth={1.5} aria-label="Note:" />
            <span data-cut="">{row.note}</span>
          </span>
        )}
        <span className={styles.place}>
          <span className={styles.spoken}>{color}, </span>
          {opening ? <OpeningMark /> : bookPercent(row.anchor.progress)}
        </span>
      </button>
      {cut && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={whole}
          onClick={() => onWhole(row.id, !whole)}
        >
          {whole ? 'Show less' : 'Show more'}
        </button>
      )}
      <span className={styles.rowActions}>
        <button
          type="button"
          className={styles.icon}
          aria-label={row.note ? 'Edit note' : 'Add note'}
          title={row.note ? 'Edit note' : 'Add note'}
          onClick={(e) => onEdit(row, e.currentTarget)}
        >
          <Pencil size={16} strokeWidth={1.5} aria-hidden />
        </button>
        <button
          type="button"
          className={styles.icon}
          aria-label={`Remove ${kind}`}
          title={`Remove ${kind}`}
          onClick={() => onRemove(row)}
        >
          <Trash2 size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </span>
    </li>
  );
});

export interface NoteGroup {
  key: string;
  title: string;
  hint?: string;
  /** A heading above the ordinary one: the book, on the screen of all books. */
  head?: ReactNode;
  lost?: boolean;
  rows: readonly Annotation[];
}

const PAGE_ROWS = 80;

/** Rows are added as the list is scrolled: there can be thousands. The current one is always there. */
function firstRows(groups: readonly NoteGroup[], max: number): readonly NoteGroup[] {
  const out: NoteGroup[] = [];
  for (const g of groups) {
    if (max <= 0) break;
    out.push(g.rows.length <= max ? g : { ...g, rows: g.rows.slice(0, max) });
    max -= g.rows.length;
  }
  return out;
}

/**
 * The list, grouped. Up and Down go through the rows, Enter goes to the passage, Delete removes it
 * and F2 opens its note, as elsewhere in Windows; Up from the first row leads to the search field.
 * Right shows all of a row that is cut off, Left takes it back. With `home` the list itself can have
 * the keyboard: the keys of a page scroll it, and Down goes to the first row in view.
 */
export function NoteList({
  groups,
  current,
  className,
  opening = null,
  home,
  top = 0,
  onLeaveUp,
  children,
  ...actions
}: NoteActions & {
  groups: readonly NoteGroup[];
  current: string | null;
  className?: string;
  opening?: string | null;
  home?: React.RefObject<HTMLDivElement | null>;
  /** How far down it begins. */
  top?: number;
  onLeaveUp?: () => void;
  children?: ReactNode;
}) {
  const own = useRef<HTMLDivElement>(null);
  const list = home ?? own;
  const all = groups.reduce((n, g) => n + g.rows.length, 0);
  const at = current ? groups.flatMap((g) => g.rows).findIndex((r) => r.id === current) : -1;
  const [max, setMax] = useState(PAGE_ROWS);
  const shown = firstRows(groups, Math.max(max, at + PAGE_ROWS / 2));
  const rowsNow = () => [...(list.current?.querySelectorAll<HTMLElement>('[data-note-row]') ?? [])];
  const more = () => {
    if (max < all) setMax((n) => Math.max(n, at + PAGE_ROWS / 2) + PAGE_ROWS);
  };

  const [whole, setWhole] = useState<ReadonlySet<string>>(() => new Set());
  const [onWhole] = useState(() => (id: string, on: boolean) => {
    setWhole((now) => {
      const next = new Set(now);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  });
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return; // jsdom
    const watch = new ResizeObserver(() => setWidth(list.current?.clientWidth ?? 0));
    watch.observe(list.current!);
    return () => watch.disconnect();
  }, [list]);

  // The keyboard is on the list from the start, or on the row that a book was opened from.
  useLayoutEffect(() => {
    const el = list.current!;
    if (!home) return;
    el.scrollTop = top;
    quietFocus(rowsNow().find((row) => row.dataset.noteRow === current) ?? el);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Back in the list: at the row that was opened last.
  useEffect(() => {
    rowsNow()
      .find((el) => el.dataset.noteRow === current)
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [current]); // eslint-disable-line react-hooks/exhaustive-deps

  // A removed row takes the focus with it: it goes to the row in its place, so that several can be
  // removed one after the other.
  const removed = useRef<number | null>(null);
  const remove = (row: Annotation) => {
    const el = rowsNow().find((r) => r.dataset.noteRow === row.id);
    if (el?.closest('li')?.contains(document.activeElement))
      removed.current = rowsNow().indexOf(el);
    actions.onRemove(row);
  };
  useEffect(() => {
    const index = removed.current;
    if (index === null || (document.activeElement && document.activeElement !== document.body))
      return;
    removed.current = null;
    const rows = rowsNow();
    if (rows.length) rows[Math.min(index, rows.length - 1)]!.focus();
    else onLeaveUp?.();
  }, [groups, onLeaveUp]);

  const latest = useRef({ ...actions, onRemove: remove });
  useEffect(() => {
    latest.current = { ...actions, onRemove: remove };
  });
  const [stable] = useState<NoteActions>(() => ({
    onOpen: (row) => latest.current.onOpen(row),
    onEdit: (row, from) => latest.current.onEdit(row, from),
    onRemove: (row) => latest.current.onRemove(row),
  }));

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target === list.current) {
      if (e.key !== 'ArrowDown') return;
      const top = list.current!.getBoundingClientRect().top;
      const rows = rowsNow();
      (rows.find((el) => el.getBoundingClientRect().top >= top) ?? rows[0])?.focus();
      return e.preventDefault();
    }
    const li = (e.target as Element).closest('li');
    const main = li?.querySelector<HTMLElement>('[data-note-row]');
    if (!main) return;
    const rows = rowsNow();
    const i = rows.indexOf(main);
    const row = groups.flatMap((g) => g.rows).find((r) => r.id === main.dataset.noteRow);
    switch (e.key) {
      case 'ArrowDown':
        rows[i + 1]?.focus();
        if (i + 2 >= rows.length) more();
        break;
      case 'ArrowUp':
        if (i > 0) rows[i - 1]!.focus();
        else onLeaveUp?.();
        break;
      case 'Home':
        rows[0]?.focus();
        break;
      case 'End':
        rows.at(-1)?.focus();
        more();
        break;
      case 'Delete':
        if (row) remove(row);
        break;
      case 'F2':
        if (row) actions.onEdit(row, main);
        break;
      default:
        return;
    }
    e.preventDefault();
  };
  return (
    <div
      ref={list}
      className={className}
      tabIndex={home && -1}
      onKeyDown={onKeyDown}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollTop + el.clientHeight > el.scrollHeight - 1000) more();
      }}
    >
      {children}
      {shown.map((g) => (
        <section key={g.key} aria-label={g.title} className={styles.group}>
          {g.head}
          <h3 className={styles.groupHead} title={g.title}>
            {g.title}
          </h3>
          {g.hint && <p className={styles.groupHint}>{g.hint}</p>}
          <ul className={styles.rows}>
            {g.rows.map((row) => (
              <Row
                key={row.id}
                row={row}
                current={row.id === current}
                lost={!!g.lost}
                opening={row.id === opening}
                whole={whole.has(row.id)}
                onWhole={onWhole}
                width={width}
                {...stable}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The search field and the colours that narrow the list. */
export function NoteFilterBar({
  filter,
  onChange,
  field,
  onDown,
  onEscape,
  children,
}: {
  filter: NoteFilter;
  onChange(filter: NoteFilter): void;
  field: React.RefObject<HTMLInputElement | null>;
  /** Down or Enter in the field: into the list. */
  onDown(): void;
  /** Escape in an empty field; without it, Escape is not the field's at all. */
  onEscape?(): void;
  children?: ReactNode;
}) {
  const { text, color } = filter;
  return (
    <div className={styles.filter}>
      <SearchField
        ref={field}
        label="Search highlights and notes"
        maxLength={200}
        value={text}
        onChange={(next) => onChange({ ...filter, text: next })}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'ArrowDown' || e.key === 'Enter') onDown();
          else if (e.key === 'Escape' && onEscape) {
            if (text) onChange({ ...filter, text: '' });
            else onEscape();
          } else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      <div className={styles.tools}>
        <span className={styles.dots} role="group" aria-label="Show one colour">
          {ANNOTATION_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={styles.dotButton}
              data-note-color={c}
              aria-label={COLOR_NAMES[c]}
              title={color === c ? 'Show all colours' : `Only ${COLOR_NAMES[c].toLowerCase()}`}
              aria-pressed={color === c}
              onClick={() => onChange({ ...filter, color: color === c ? null : c })}
            >
              <span className={styles.dot} />
            </button>
          ))}
        </span>
        <span className={styles.space} />
        {children}
      </div>
    </div>
  );
}
