/**
 * Title-bar mouse semantics (contract: window_start_drag UI note). `again`: the press before was on
 * the empty part of this same bar too. The second press of a double click on a button that changed the
 * screen lands on the new screen's bar.
 */
export type DragAction = 'drag' | 'toggle-maximize' | null;

export function dragAction(e: { button: number; detail: number }, again: boolean): DragAction {
  if (e.button !== 0) return null;
  if (e.detail === 2) return again ? 'toggle-maximize' : null;
  return e.detail === 1 ? 'drag' : null;
}

/** Controls inside the bar never start a drag. */
export const NO_DRAG_SELECTOR =
  'button, a, input, select, textarea, [role="button"], [data-no-drag]';
