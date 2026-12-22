/**
 * Tells when text in a section document has been selected for good: the button is up, and no second
 * or third click follows that would select a word or a paragraph instead. Selecting with the keyboard
 * (Shift and the arrows) counts once it pauses.
 */
export interface SelectionHooks {
  /** `crossed`: the pointer was let go over the text of another section, where no selection reaches. */
  onSettled(crossed: boolean): void;
  /** Nothing is selected any more, or something else is about to be. */
  onGone(): void;
}

const CLICKS_MS = 220;

export function watchSelection(doc: Document, iframe: HTMLIFrameElement, on: SelectionHooks): void {
  // The listeners go with the document.
  const win = doc.defaultView!;
  let down = false;
  let crossed = false;
  let timer = 0;
  let was = false;
  const selected = () => {
    const s = doc.getSelection();
    return !!s && !s.isCollapsed && s.toString().trim() !== '';
  };
  const later = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!down && doc.defaultView && selected()) on.onSettled(crossed);
    }, CLICKS_MS);
  };
  win.addEventListener(
    'pointerdown',
    (e) => {
      window.clearTimeout(timer);
      down = e.button === 0 && e.pointerType !== 'touch'; // a finger scrolls; it selects by holding
      crossed = false;
      on.onGone();
    },
    true,
  );
  win.addEventListener(
    'pointerup',
    (e) => {
      if (!down) return;
      down = false;
      const frame = iframe.getBoundingClientRect();
      const under = document.elementFromPoint?.(frame.left + e.clientX, frame.top + e.clientY);
      crossed = under?.localName === 'iframe' && under !== iframe;
      if (selected()) later();
    },
    true,
  );
  win.addEventListener('pointercancel', () => (down = false), true);
  win.addEventListener(
    'contextmenu',
    () => {
      window.clearTimeout(timer);
      down = false;
      on.onGone();
    },
    true,
  );
  doc.addEventListener('selectionchange', () => {
    if (down) {
      was = false; // told at the press
      return;
    }
    const now = selected();
    if (now) later();
    // A click puts the caret somewhere: nothing was selected, so nothing went.
    else if (was) on.onGone();
    was = now;
  });
}
