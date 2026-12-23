/**
 * Up, Down, Home and End in a list of rows: one rule for every list of the sidebar. `at` is the row
 * with the focus (-1: none yet). The row to go to, -1 for above the first one, null when the key is
 * not one of these: with Ctrl or Alt they belong to the book and the app.
 */
export function rowFor(
  e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean },
  at: number,
  count: number,
): number | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  switch (e.key) {
    case 'ArrowDown':
      return Math.min(at + 1, count - 1);
    case 'ArrowUp':
      return Math.max(at - 1, -1);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** The rows of a list, whatever they are made of: each marks what takes its focus with `data-row`. */
export const rowsIn = (list: HTMLElement | null | undefined): HTMLElement[] => [
  ...(list?.querySelectorAll<HTMLElement>('[data-row]') ?? []),
];

/**
 * The same for rows that are buttons, each in an <li> with what else belongs to it. True when the
 * key was one for the list; it is used up then, also at both ends, so that the book stays.
 */
export function moveInRows(
  e: React.KeyboardEvent,
  list: HTMLElement | null,
  { onLeaveUp, onEnd }: { onLeaveUp?: () => void; onEnd?: () => void } = {},
): boolean {
  const item = (e.target as Element).closest('li');
  const rows = rowsIn(list);
  const to = rowFor(
    e,
    rows.findIndex((row) => item?.contains(row)),
    rows.length,
  );
  if (to === null) return false;
  e.preventDefault();
  if (to < 0) onLeaveUp?.();
  else rows[to]?.focus();
  if (to >= rows.length - 1) onEnd?.();
  return true;
}

/**
 * A key leads into a list: the marked row takes the focus if it can be seen, else the first that can,
 * so that the list stays where it was left. False when it has no rows.
 */
export function enterList(list: HTMLElement | null | undefined): boolean {
  const rows = rowsIn(list);
  let box = rows[0]?.parentElement;
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  let seen = rows;
  if (box) {
    // Clear of what lies over the list's edges, or the browser would scroll to the row after all. At
    // its top there is nowhere to scroll to.
    const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(box);
    const view = box.getBoundingClientRect();
    const from = view.top + (box.scrollTop > 0 ? parseFloat(scrollPaddingTop) || 0 : 0);
    const to = view.bottom - (parseFloat(scrollPaddingBottom) || 0);
    seen = rows.filter((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      return top >= from && bottom <= to;
    });
  }
  const row = seen.find((r) => r.matches('[aria-current="true"]')) ?? seen[0] ?? rows[0];
  row?.focus();
  return !!row;
}
