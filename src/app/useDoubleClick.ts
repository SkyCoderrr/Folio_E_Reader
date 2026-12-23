import { useEffect } from 'react';

/** What a press is on: the control, whatever of it (an icon that changes) is under the pointer. */
const pressedOn = (target: EventTarget | null) =>
  (target as Element | null)?.closest('button, a, input, select, textarea, [role], header') ?? target;
/** The buttons there open, leave or switch something: twice in one go is not meant. */
const inTitleBar = (at: EventTarget | null) => (at as Element | null)?.matches('[data-title-bar] button') ?? false;

/**
 * A double click is meant for what its first press was on. When that has gone to another screen,
 * closed or changed places, something else is under the pointer by the second one: that is not pressed.
 */
export function useDoubleClick(): void {
  useEffect(() => {
    let first: EventTarget | null = null;
    /** The press under way is the second one, and not wanted. */
    let astray = false;
    const stop = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const down = (e: MouseEvent) => {
      const at = pressedOn(e.target);
      astray = e.button === 0 && e.detail > 1 && (at !== first || inTitleBar(at));
      if (astray) stop(e);
      else first = at;
    };
    const click = (e: MouseEvent) => {
      if (astray && e.detail > 1) stop(e);
    };
    window.addEventListener('mousedown', down, true);
    for (const type of ['click', 'dblclick'] as const) window.addEventListener(type, click, true);
    return () => {
      window.removeEventListener('mousedown', down, true);
      for (const type of ['click', 'dblclick'] as const) window.removeEventListener(type, click, true);
    };
  }, []);
}
