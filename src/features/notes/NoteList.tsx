import {
  memo,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { NotebookPen, Pencil, Trash2 } from 'lucide-react';
import { ANNOTATION_COLORS, type Annotation } from '@contract/types';
import { moveInRows, rowInView } from '../../ui/listKeys';
import { useLongList } from '../../ui/listPlaces';
import { quietFocus } from '../../ui/quietFocus';
import { SearchField } from '../../ui/SearchField';
import { Tooltip } from '../../ui/Tooltip';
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
        <Tooltip label={row.note ? 'Edit note' : 'Add note'}>
          <button
            type="button"
            className={styles.icon}
            aria-label={row.note ? 'Edit note' : 'Add note'}
            onClick={(e) => onEdit(row, e.currentTarget)}
          >
            <Pencil size={16} strokeWidth={1.5} aria-hidden />
          </button>
        </Tooltip>
        <Tooltip label={`Remove ${kind}`}>
          <button
            type="button"
            className={styles.icon}
            aria-label={`Remove ${kind}`}
            onClick={() => onRemove(row)}
          >
            <Trash2 size={16} strokeWidth={1.5} aria-hidden />
          </button>
        </Tooltip>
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
const rowsIn = (list: HTMLElement | null) => [
  ...(list?.querySelectorAll<HTMLElement>('[data-note-row]') ?? []),
];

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
  const all = groups.reduce((n, g) => n + g.rows.length, 0);
  const at = current ? groups.flatMap((g) => g.rows).findIndex((r) => r.id === current) : -1;
  const { list, max, more, onScroll } = useLongList({
    name: 'notes',
    top,
    step: PAGE_ROWS,
    total: all,
    at,
    current,
    currentRow: () => rowsIn(list.current).find((el) => el.dataset.noteRow === current),
  });
  const shown = firstRows(groups, max);
  useImperativeHandle(home, () => list.current!, [list]);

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
    if (home)
      quietFocus(rowsIn(list.current).find((el) => el.dataset.noteRow === current) ?? list.current);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A removed row takes the focus with it: it goes to the row in its place, so that several can be
  // removed one after the other.
  const removed = useRef<number | null>(null);
  const remove = (row: Annotation) => {
    const el = rowsIn(list.current).find((r) => r.dataset.noteRow === row.id);
    if (el?.closest('li')?.contains(document.activeElement))
      removed.current = rowsIn(list.current).indexOf(el);
    actions.onRemove(row);
  };
  useEffect(() => {
    const index = removed.current;
    if (index === null || (document.activeElement && document.activeElement !== document.body))
      return;
    removed.current = null;
    const rows = rowsIn(list.current);
    if (rows.length) rows[Math.min(index, rows.length - 1)]!.focus();
    else onLeaveUp?.();
  }, [list, groups, onLeaveUp]);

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
    if (e.target === list.current) {
      // The list itself has the keyboard: the keys of a page scroll it.
      if (e.key !== 'ArrowDown' || e.ctrlKey || e.altKey || e.metaKey) return;
      rowInView(rowsIn(list.current))?.focus();
      return e.preventDefault();
    }
    if (moveInRows(e, rowsIn(list.current), { onLeaveUp, onEnd: more })) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const main = (e.target as Element).closest('li')?.querySelector<HTMLElement>('[data-note-row]');
    const row = main && groups.flatMap((g) => g.rows).find((r) => r.id === main.dataset.noteRow);
    if (!row) return;
    if (e.key === 'Delete') remove(row);
    else if (e.key === 'F2') actions.onEdit(row, main);
    else return;
    e.preventDefault();
  };
  return (
    <div
      ref={list}
      className={className}
      tabIndex={home && -1}
      onKeyDown={onKeyDown}
      onScroll={onScroll}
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
            <Tooltip key={c} label={color === c ? 'Show all colours' : `Only ${COLOR_NAMES[c].toLowerCase()}`}>
              <button
                type="button"
                className={styles.dotButton}
                data-note-color={c}
                aria-label={COLOR_NAMES[c]}
                aria-pressed={color === c}
                onClick={() => onChange({ ...filter, color: color === c ? null : c })}
              >
                <span className={styles.dot} />
              </button>
            </Tooltip>
          ))}
        </span>
        <span className={styles.space} />
        {children}
      </div>
    </div>
  );
}
