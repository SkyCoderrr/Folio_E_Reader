/**
 * After a screen or dialog closed whose way in is gone (a menu entry, a button of the screen
 * before): focus goes to the open book's text or the library list, never to <body>. Focus that
 * already went somewhere is left alone.
 */
export function returnFocus(): void {
  requestAnimationFrame(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    document
      .querySelector<HTMLElement>('[data-reading-surface], [role="listbox"]')
      ?.focus({ preventScroll: true });
  });
}
