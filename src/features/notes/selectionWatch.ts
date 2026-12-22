/**
 * Tells when text in a section document has been selected for good: the button is up, and no second
 * or third click follows that would select a word or a paragraph instead. Selecting with the keyboard
 * (Shift and the arrows) counts once it pauses.
 */
export interface SelectionHooks {
  onSettled(): void;
  /** Nothing is selected any more, or something else is about to be. */
  onGone(): void;
}

const CLICKS_MS = 220;

/**
 * The answer tells, at any time, whether the selection was let go over the text of another section,
 * where no selection reaches. Changed after that, with the keyboard, it is one inside this section.
 */
export function watchSelection(
  doc: Document,
  iframe: HTMLIFrameElement,
  on: SelectionHooks,
): () => boolean {
  // The listeners go with the document.
  const win = doc.defaultView!;
  let down = false;
  /** The selection that was let go over another section. */
  let crossed: Range | null = null;
  let timer = 0;
  let was = false;
  const selected = () => {
    const s = doc.getSelection();
    return !!s && !s.isCollapsed && s.toString().trim() !== '';
  };
  const same = (kept: Range) => {
    const s = doc.getSelection();
    const now = s?.rangeCount ? s.getRangeAt(0) : null;
    return (
      now?.startContainer === kept.startContainer &&
      now.startOffset === kept.startOffset &&
      now.endContainer === kept.endContainer &&
      now.endOffset === kept.endOffset
    );
  };
  const later = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!down && doc.defaultView && selected()) on.onSettled();
    }, CLICKS_MS);
  };
  win.addEventListener(
    'pointerdown',
    (e) => {
      window.clearTimeout(timer);
      down = e.button === 0 && e.pointerType !== 'touch'; // a finger scrolls; it selects by holding
      crossed = null;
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
      if (!selected()) return;
      const over = under?.localName === 'iframe' && under !== iframe;
      crossed = over ? doc.getSelection()!.getRangeAt(0).cloneRange() : null;
      later();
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
  return () => crossed !== null && same(crossed);
}
