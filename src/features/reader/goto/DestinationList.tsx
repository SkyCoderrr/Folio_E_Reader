import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Bookmark, Search } from 'lucide-react';
import { bookPercent } from '../../toc/bookPercent';
import type { TocSpan } from '../../toc/tocModel';
import type { ContentsEntry, Span } from './contentsIndex';
import { exactPercent, placed, showFrom, type Destination } from './destinations';
import styles from './goto.module.css';

export const ROW_PX = 32;
/** Rows drawn on each side of the view, so that a quick scroll shows no gaps. */
const OVERSCAN = 6;
/** Columns before a match in the chapter of a bookmark, which has the smaller part of the row. */
const CHAPTER_LEAD = 10;

export interface DestinationListProps {
  id: string;
  rows: readonly Destination[];
  active: number;
  /** The rows are read around the active one: it belongs in the middle of the view. */
  around: boolean;
  /** Rows the list has room for; the room stays the same while the reader types. */
  room: number;
  entries: readonly ContentsEntry[];
  spans: readonly TocSpan[];
  numbers: readonly number[];
  current: string | null | undefined;
  /** false while the book is measured: percentages would change under the reader's eyes. */
  measured: boolean;
  /** Keep the active row in view; not when it is only the one under the pointer. */
  follow: boolean;
  onHover: (row: number) => void;
  onPick: (row: number) => void;
}

/** The answers to what is typed. Equal rows, only those near the view drawn: a book has thousands. */
export function DestinationList(p: DestinationListProps) {
  const { id, rows, active, around, room, follow, onHover, onPick } = p;
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const height = room * ROW_PX;

  const seen = useRef<readonly Destination[] | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const view = el.clientHeight || height;
    const y = Math.max(0, active) * ROW_PX;
    if (seen.current !== rows) el.scrollTop = around ? Math.max(0, y - Math.floor(view / ROW_PX / 2) * ROW_PX) : 0;
    else if (!follow) return;
    seen.current = rows;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW_PX > el.scrollTop + view) el.scrollTop = y + ROW_PX - view;
    setTop(el.scrollTop);
  }, [rows, active, around, follow, height]);

  const first = Math.max(0, Math.floor(top / ROW_PX) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((top + height) / ROW_PX) + OVERSCAN);
  // The active row is always there, also out of sight: the field names it to a screen reader.
  const drawn = Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i);
  if (active >= 0 && active < first) drawn.unshift(active);
  else if (active >= last) drawn.push(active);
  const digits = useMemo(() => String(p.numbers.reduce((max, n) => Math.max(max, n), 0)).length, [p.numbers]);
  return (
    <div
      ref={box}
      id={`${id}-list`}
      className={styles.list}
      style={{ '--list-h': `${height}px`, '--number-w': `${digits}ch` } as CSSProperties}
      role="listbox"
      aria-label="Places"
      tabIndex={-1}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      onMouseDown={(e) => e.preventDefault()} // the cursor stays in the field
    >
      <div style={{ height: rows.length * ROW_PX }} role="presentation">
        {drawn.map((at) => {
          const row = rows[at]!;
          return (
            <div
              key={at}
              id={`${id}-${at}`}
              role="option"
              aria-selected={at === active}
              aria-setsize={rows.length}
              aria-posinset={at + 1}
              className={styles.row}
              style={{ top: at * ROW_PX, height: ROW_PX }}
              {...rowState(row, p)}
              onPointerMove={() => at !== active && onHover(at)}
              onClick={() => onPick(at)}
            >
              <Row
                row={row}
                entry={row.kind === 'entry' ? p.entries[row.entry] : undefined}
                span={row.kind === 'entry' ? p.spans[row.entry] : undefined}
                number={row.kind === 'entry' ? p.numbers[row.entry] : undefined}
                around={around}
                measured={p.measured}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

const rowState = (row: Destination, p: DestinationListProps) => {
  if (row.kind === 'place') return { 'data-place': '' };
  if (row.kind !== 'entry') return {};
  const off = !placed(p.spans[row.entry]);
  return {
    'aria-disabled': off || undefined,
    'aria-current': p.entries[row.entry]?.key === p.current ? ('true' as const) : undefined,
  };
};

interface RowProps extends Pick<DestinationListProps, 'around' | 'measured'> {
  row: Destination;
  /** What the contents say about it, for a chapter. */
  entry?: ContentsEntry;
  span?: TocSpan;
  number?: number;
}

function Row({ row, entry, span, number, around, measured }: RowProps) {
  switch (row.kind) {
    case 'place':
      return (
        <>
          <span className={styles.number} />
          <span className={styles.label}>
            <b>{row.here ? bookPercent(row.progress) : exactPercent(row.progress)}</b>
            <span className={styles.more}>{row.here ? 'This page' : 'of the book'}</span>
          </span>
        </>
      );
    case 'entry': {
      if (!entry) return null;
      const level = around ? entry.key.split('.').length - 1 : 0;
      return (
        <>
          <span className={styles.number}>
            <span>{number || ''}</span>
          </span>
          <span className={styles.label} title={entry.label} dir="auto" style={level ? { paddingInlineStart: level * 12 } : undefined}>
            <Marked text={entry.label} marks={row.marks} />
            {!around && entry.parent && <span className={styles.more}>{entry.parent}</span>}
          </span>
          {measured && placed(span) && <span className={styles.percent}>{bookPercent(span!.from)}</span>}
        </>
      );
    }
    case 'bookmark': {
      const { label, excerpt, progress } = row.row;
      const heading = startsWithTitle(excerpt, label);
      return (
        <>
          <Bookmark size={14} strokeWidth={1.5} className={styles.icon} aria-hidden />
          <span className={styles.bookmark} title={excerpt && !heading ? `${label}\n${excerpt}` : excerpt || label}>
            {excerpt && (
              <span className={styles.excerpt} dir="auto">
                <Marked text={excerpt} marks={row.marks} />
              </span>
            )}
            {!heading && (
              <span className={excerpt ? styles.chapter : styles.excerpt} dir="auto">
                <Marked text={label} marks={row.labelMarks} lead={excerpt ? CHAPTER_LEAD : undefined} />
              </span>
            )}
          </span>
          {measured && <span className={styles.percent}>{bookPercent(progress)}</span>}
        </>
      );
    }
    case 'search':
      return (
        <>
          <Search size={14} strokeWidth={1.5} className={styles.icon} aria-hidden />
          <span className={styles.label}>Search the text for “{row.text}”</span>
        </>
      );
  }
}

/** A bookmark on the heading of a chapter: the line it is on says the title already. */
const startsWithTitle = (excerpt: string, title: string): boolean =>
  title !== '' && excerpt.replace(/\s+/g, '').startsWith(title.replace(/\s+/g, ''));

/** The text from a little before its first match, with every match marked. */
function Marked({ text, marks, lead }: { text: string; marks: readonly Span[]; lead?: number }) {
  const from = showFrom(text, marks, lead);
  const out: ReactNode[] = from ? ['…'] : [];
  let at = from;
  for (const [start, end] of marks) {
    const begin = Math.max(at, start); // words can share letters
    if (end <= begin) continue;
    out.push(text.slice(at, begin), <mark key={begin}>{text.slice(begin, end)}</mark>);
    at = end;
  }
  return (
    <span className={styles.text}>
      {out}
      {text.slice(at)}
    </span>
  );
}
