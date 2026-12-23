import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { ChevronsUpDown } from 'lucide-react';
import { Button, Popover } from '../../ui/kit';
import { useFonts } from '../../state/settingsStore';
import { filterFonts } from './fontFilter';
import { APPEARANCE } from './panelMode';
import styles from './appearance.module.css';

const ROW = 32;
const VIEW = 264;
const PAGE = Math.floor(VIEW / ROW) - 1;
const OVERSCAN = 6;

interface Props {
  label: string;
  value: string;
  onChange: (family: string) => void;
  /** CJK picker: the "CJK only" filter starts on. */
  cjk?: boolean;
}

/** Popover list; every family is rendered in its own typeface, windowed by row. */
export function FontPicker({ label, value, onChange, cjk = false }: Props) {
  const { fonts } = useFonts();
  const [open, setOpen] = useState(false);
  /** RS-03.5: the saved family is gone (uninstalled); text falls back via the CSS stack. */
  const missing =
    fonts !== null &&
    fonts.length > 0 &&
    !fonts.some((f) => f.family === value || f.localizedFamilies.includes(value));
  return (
    <Popover
      label={label}
      open={open}
      onOpenChange={setOpen}
      over={APPEARANCE}
      stays
      trigger={
        <button type="button" className={styles.fontTrigger} aria-label={`${label}: ${value}`}>
          <span style={{ fontFamily: `"${value}", serif` }}>{value}</span>
          {missing ? <span className={styles.notInstalled}>Not installed</span> : null}
          <ChevronsUpDown size={16} strokeWidth={1.5} aria-hidden />
        </button>
      }
    >
      {/* Mounted per opening, so each one starts with no search and the current font in view. */}
      <FontList
        label={label}
        value={value}
        cjk={cjk}
        onPick={(family) => {
          onChange(family);
          setOpen(false);
        }}
      />
    </Popover>
  );
}

function FontList({
  label,
  value,
  cjk,
  onPick,
}: {
  label: string;
  value: string;
  cjk: boolean;
  onPick: (family: string) => void;
}) {
  const { fonts, failed, retry } = useFonts();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [cjkOnly, setCjkOnly] = useState(cjk);
  const [top, setTop] = useState(0);
  const list = useMemo(() => filterFonts(fonts ?? [], query, cjkOnly), [fonts, query, cjkOnly]);
  const current = list.findIndex((f) => f.family === value || f.localizedFamilies.includes(value));
  /** The row the arrow keys are on; null = the font in use, or the first match of a search. */
  const [moved, setMoved] = useState<number | null>(null);
  const active = Math.min(moved ?? (query.trim() || current < 0 ? 0 : current), list.length - 1);

  const scrollTo = (row: number, centre = false) => {
    const el = box.current;
    if (!el) return;
    const view = el.clientHeight || VIEW;
    const y = row * ROW;
    if (centre) el.scrollTop = Math.max(0, y - (view - ROW) / 2);
    else if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW > el.scrollTop + view) el.scrollTop = y + ROW - view;
    setTop(el.scrollTop);
  };
  // Opening, the fonts arriving and each new filter put the active row in view.
  useLayoutEffect(() => {
    scrollTo(Math.max(0, active), true);
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (row: number) => {
    const next = Math.max(0, Math.min(list.length - 1, row));
    setMoved(next);
    scrollTo(next);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || !list.length) return;
    const to: Record<string, number | undefined> = {
      ArrowDown: active + 1,
      ArrowUp: active - 1,
      PageDown: active + PAGE,
      PageUp: active - PAGE,
      // In a typed search Home and End move the caret, as in any field; Ctrl always means the list.
      ...(e.ctrlKey || !query ? { Home: 0, End: list.length - 1 } : {}),
    };
    const row = to[e.key];
    if (row !== undefined) {
      e.preventDefault();
      move(row);
    } else if (e.key === 'Enter' && list[active]) {
      e.preventDefault();
      onPick(list[active].family);
    }
  };
  const sample = cjk ? list[active] : undefined;
  const first = Math.max(0, Math.floor(top / ROW) - OVERSCAN);
  const last = Math.min(list.length, Math.ceil((top + VIEW) / ROW) + OVERSCAN);
  return (
    <div className={styles.fontPop}>
      <input
        className={styles.search}
        role="combobox"
        aria-expanded
        aria-autocomplete="list"
        aria-controls={`${id}-list`}
        aria-activedescendant={active >= first && active < last ? `${id}-${active}` : undefined}
        aria-label={`Search ${label}`}
        placeholder="Search fonts"
        spellCheck={false}
        value={query}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          setQuery(e.target.value);
          setMoved(null);
        }}
      />
      <label className={styles.filter}>
        <input
          type="checkbox"
          checked={cjkOnly}
          onChange={(e) => {
            setCjkOnly(e.target.checked);
            setMoved(null);
          }}
        />
        Only fonts with Chinese, Japanese or Korean
      </label>
      <div
        ref={box}
        id={`${id}-list`}
        className={styles.fontList}
        style={{ '--font-list-h': `${Math.min(VIEW, list.length * ROW)}px` } as CSSProperties}
        role="listbox"
        aria-label={label}
        tabIndex={-1}
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      >
        {fonts === null && !failed ? <p className={styles.empty}>Loading fonts…</p> : null}
        {fonts === null && failed ? (
          <div className={styles.empty} role="alert">
            <p>The list of fonts could not be read.</p>
            <Button onClick={retry}>Try again</Button>
          </div>
        ) : null}
        {fonts && list.length === 0 ? (
          <p className={styles.empty}>
            {query.trim() ? `No fonts match “${query.trim()}”.` : 'No fonts found.'}
          </p>
        ) : null}
        <div style={{ height: list.length * ROW, position: 'relative' }}>
          {list.slice(first, last).map((f, i) => {
            const row = first + i;
            return (
              <button
                key={f.family}
                id={`${id}-${row}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={row === current}
                aria-setsize={list.length}
                aria-posinset={row + 1}
                data-active={row === active || undefined}
                className={styles.fontRow}
                style={{ top: row * ROW, height: ROW }}
                onPointerMove={() => row !== active && setMoved(row)}
                onClick={() => onPick(f.family)}
              >
                <span style={{ fontFamily: `"${f.family}", serif` }}>{f.family}</span>
                {f.localizedFamilies[0] ? (
                  <span className={styles.localized} style={{ fontFamily: `"${f.family}", serif` }}>
                    {f.localizedFamilies[0]}
                  </span>
                ) : null}
                {f.cjk && !cjkOnly ? <span className={styles.cjkTag}>CJK</span> : null}
              </button>
            );
          })}
        </div>
      </div>
      {/* Most Chinese fonts are listed by a Latin name, which says nothing of their characters. */}
      {cjk ? (
        <p className={styles.fontSample} aria-hidden style={{ fontFamily: `"${sample?.family ?? value}", serif` }}>
          {sample && !sample.cjk ? '' : '山水之间，风起云涌。永'}
        </p>
      ) : null}
    </div>
  );
}
