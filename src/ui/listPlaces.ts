import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';

/** How a list was left. `of`: what it listed; another content starts at its top. */
interface ListPlace {
  of: string;
  top: number;
  /** It had drawn so many rows by then, and `current` was the row that is marked. */
  rows: number;
  current: string | null;
}

/**
 * Where the lists of a panel were left. A list goes with its tab or panel and is made anew when that
 * is shown again, so the panel keeps this for it. Without a provider nothing is remembered.
 */
export const ListPlaces = createContext<Map<string, ListPlace> | null>(null);

interface ListPlaceOptions {
  name: string;
  /** How far down it begins when nothing is remembered of it. */
  top?: number;
  of?: string;
  rows?: number;
  current?: string | null;
  /** The marked row: brought into view when it is another one than the list was left with. */
  currentRow?: () => Element | null | undefined;
}

/** Brings a list back to where it was scrolled to, and its marked row into view when it changes. */
export function useListPlace<E extends HTMLElement = HTMLDivElement>({
  name,
  top = 0,
  of = '',
  rows = 0,
  current = null,
  currentRow,
}: ListPlaceOptions): RefObject<E | null> {
  const list = useRef<E>(null);
  const places = useContext(ListPlaces);
  const latest = useRef({ rows, current, currentRow, top });
  useLayoutEffect(() => {
    latest.current = { rows, current, currentRow, top };
  });
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const left = places?.get(name);
    el.scrollTop = left?.of === of ? left.top : latest.current.top;
    shown.current = left?.of === of ? left.current : null;
    return () => {
      const { rows, current } = latest.current;
      places?.set(name, { of, top: el.scrollTop, rows, current });
    };
  }, [places, name, of]);
  useEffect(() => {
    if (current !== shown.current)
      latest.current.currentRow?.()?.scrollIntoView?.({ block: 'nearest' });
    shown.current = current;
  }, [current, of]);
  return list;
}

/** Closer than this to the end of the drawn rows, more of them are drawn. */
const NEAR_END_PX = 1000;

/**
 * The same for a list that can have thousands of rows: more of them are drawn as it is scrolled, and
 * always those up to the marked one, which is number `at` (-1: none).
 */
export function useLongList({
  step,
  total,
  at,
  ...place
}: Omit<ListPlaceOptions, 'rows'> & { step: number; total: number; at: number }) {
  const { name, of = '' } = place;
  const places = useContext(ListPlaces);
  const [drawn, setDrawn] = useState(() => {
    const left = places?.get(name);
    return { of, rows: left?.of === of ? left.rows : step };
  });
  const max = Math.max(drawn.of === of ? drawn.rows : step, at + step / 2);
  const list = useListPlace({ ...place, rows: max });
  const more = () => {
    if (max < total) setDrawn({ of, rows: max + step });
  };
  const onScroll = () => {
    const el = list.current;
    if (el && el.scrollTop + el.clientHeight > el.scrollHeight - NEAR_END_PX) more();
  };
  return { list, max, more, onScroll };
}
