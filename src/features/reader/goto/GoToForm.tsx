import { useId, useMemo, useState, type CompositionEvent, type KeyboardEvent } from 'react';
import type { TocItem } from '../../../engine/book/BookSource';
import type { BookmarkRowData } from '../../toc/TocSidebar';
import { useShortcut } from '../../../ui/useShortcut';
import { bookPercent } from '../../toc/bookPercent';
import type { TocSpan } from '../../toc/tocModel';
import { contentsIndex } from './contentsIndex';
import { DestinationList } from './DestinationList';
import { answer, entryNumbers, NO_BOOKMARKS, placed, type GoToBook } from './destinations';
import styles from './goto.module.css';

/** The places of the open book, and how to go to one. */
export interface GoToPlaces {
  toc: TocItem[];
  spans: readonly TocSpan[];
  /** Key of the contents entry the reader is in; null before the first, undefined: not known yet. */
  current: string | null | undefined;
  entryAt: (progress: number) => string | null | undefined;
  measured: boolean;
  bookmarks: readonly BookmarkRowData[];
  onEntry: (href: string) => void;
  onBookmark: (id: string) => void;
  /** Looks for a text no chapter title contains in the book itself. */
  onSearch: (text: string) => void;
}

interface Props {
  places: GoToPlaces;
  progress: number;
  onGo: (progress: number) => void;
  onClose: () => void;
}

const MOST_ROWS = 8;
const LEAST_ROWS = 3;

/** Letters and symbols an input method still has to make words of: pinyin, romaji, Bopomofo. */
const UNFINISHED = /[a-z\p{Script=Bopomofo}]/iu;

/**
 * "Go to": a percentage, a contents number, a bookmark or words of a chapter title. Looking around
 * here moves nothing; the book moves once, on Enter or a click on a row.
 */
export function GoToForm({ places, progress, onGo, onClose }: Props) {
  const { toc, spans, current, entryAt, measured, bookmarks } = places;
  const id = useId();
  const markKey = useShortcut('bookmark.toggle');
  const [text, setText] = useState(() => bookPercent(progress));
  const [untouched, setUntouched] = useState(true);
  /** What was typed before the letters of an input method that are not words yet ("huaguo"). */
  const [before, setBefore] = useState<{ text: string; untouched: boolean } | null>(null);
  /** The row the reader went to, by a key or the pointer; null = the one the answer proposes. */
  const [moved, setMoved] = useState<{ row: number; byKey: boolean } | null>(null);

  const index = useMemo(() => contentsIndex(toc), [toc]);
  const numbers = useMemo(() => entryNumbers(spans), [spans]);
  /** Contents that lead somewhere; without them there are no chapters and numbers to ask for. */
  const hasContents = numbers.some((n) => n > 0);
  const book = useMemo<GoToBook>(
    () => ({ index, spans, current, bookmarks, entryAt }),
    [index, spans, current, bookmarks, entryAt],
  );
  const asked = before ?? { text, untouched };
  const { rows, active: proposed, around, note, invalid } = useMemo(
    () => answer(book, asked.text, progress, asked.untouched),
    [book, asked.text, progress, asked.untouched],
  );
  const active = Math.min(moved?.row ?? proposed, rows.length - 1);
  const room = Math.min(MOST_ROWS, Math.max(LEAST_ROWS, index.entries.length + 1, bookmarks.length));

  const row = rows[active];
  const nowhere = row?.kind === 'entry' && !placed(spans[row.entry]);
  const pick = (at: number) => {
    const to = rows[at];
    if (!to) return;
    if (to.kind === 'entry' && !placed(spans[to.entry])) return setMoved({ row: at, byKey: false });
    onClose();
    if (to.kind === 'place') {
      if (!to.here) onGo(to.progress);
    } else if (to.kind === 'entry') places.onEntry(index.entries[to.entry]!.href);
    else if (to.kind === 'bookmark') places.onBookmark(to.row.id);
    else places.onSearch(to.text);
  };
  const move = (to: number) => setMoved({ row: Math.max(0, Math.min(rows.length - 1, to)), byKey: true });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return e.stopPropagation(); // the input method's keys
    const steps: Record<string, number | undefined> = {
      ArrowDown: active + 1,
      ArrowUp: active - 1,
      PageDown: active + room - 1,
      PageUp: active - room + 1,
      // Home and End move the cursor, as in any field; with Ctrl they mean the list.
      ...(e.ctrlKey && { Home: 0, End: rows.length - 1 }),
    };
    const to = steps[e.key];
    if (to !== undefined) move(to);
    else if (e.key === 'Enter') pick(active);
    else return;
    e.preventDefault();
  };
  const onComposition = (e: CompositionEvent<HTMLInputElement>) => {
    const spelling = e.type !== 'compositionend' && UNFINISHED.test(e.data);
    setBefore((b) => (spelling ? (b ?? { text, untouched }) : null));
  };

  const found = rows.length > 0 && rows.at(-1)!.kind !== 'search';
  return (
    <div className={styles.form}>
      <input
        id="reader-goto"
        className={styles.input}
        role="combobox"
        aria-label="Go to"
        aria-expanded
        aria-autocomplete="list"
        aria-controls={`${id}-list`}
        aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
        aria-invalid={invalid}
        aria-describedby={`${id}-note`}
        placeholder={hasContents ? 'Chapter, 37%, #12 or @bookmark' : '37% or @bookmark'}
        autoComplete="off"
        spellCheck={false}
        maxLength={200}
        value={text}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          setText(e.currentTarget.value);
          setUntouched(false);
          setMoved(null);
        }}
        onCompositionStart={onComposition}
        onCompositionUpdate={onComposition}
        onCompositionEnd={onComposition}
        onKeyDown={onKeyDown}
      />
      <DestinationList
        id={id}
        rows={rows}
        active={active}
        around={around}
        room={room}
        entries={index.entries}
        spans={spans}
        numbers={numbers}
        current={current}
        measured={measured}
        follow={moved?.byKey ?? true}
        onHover={(at) => setMoved({ row: at, byKey: false })}
        onPick={pick}
      />
      <div className={styles.foot}>
        <p id={`${id}-note`} className={styles.note} role="status" data-invalid={invalid || undefined}>
          {nowhere
            ? 'This entry leads nowhere in the text.'
            : note === NO_BOOKMARKS && markKey
              ? `${note}. ${markKey} marks the page you are on.`
              : note}
        </p>
        {found && !nowhere && (
          <p className={styles.hint}>
            {hasContents && (
              <>
                <b>#</b> contents number{'\u2002'}
              </>
            )}
            <b>@</b> bookmarks
          </p>
        )}
      </div>
    </div>
  );
}
