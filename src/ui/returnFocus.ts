/**
 * After a screen or dialog closed whose way in is gone (a menu entry, a button of the screen
 * before): focus goes to the open book's text or the library list, never to <body>. Focus that
 * already went somewhere is left alone. `row` selects what an Undo brought back: if its list is on
 * the screen the focus goes there, unless the reader is in the text and reads on.
 */
export function returnFocus(row?: string): void {
  requestAnimationFrame(() => {
    const at = document.activeElement;
    const back =
      row && !at?.closest('[data-reading-surface]') && document.querySelector<HTMLElement>(row);
    if (back && !back.closest('[inert]')) return back.focus();
    if (at && at !== document.body) return;
    document
      .querySelector<HTMLElement>('[data-reading-surface], [role="listbox"]')
      ?.focus({ preventScroll: true });
  });
}
