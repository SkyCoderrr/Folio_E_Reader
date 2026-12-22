import { useEffect, useRef, type RefObject } from 'react';

/**
 * For a dialog that opens before its fields are there. The result is the dialog's `initialFocus`: the
 * field, if it is there in time. A field that comes later takes the focus from the dialog itself, or
 * from the page behind it, but not from a control the user has gone to meanwhile.
 */
export function useFirstField(
  body: RefObject<HTMLElement | null>,
  selector: string,
  ready: boolean,
): () => HTMLElement | null {
  const placed = useRef(false);
  useEffect(() => {
    if (!ready || placed.current) return;
    placed.current = true;
    const field = body.current?.querySelector<HTMLElement>(selector);
    const dialog = field?.closest('[role="dialog"]');
    const at = document.activeElement;
    if (at === dialog || !dialog?.contains(at)) field?.focus();
  }, [ready, body, selector]);
  return () => body.current?.querySelector<HTMLElement>(selector) ?? null;
}
