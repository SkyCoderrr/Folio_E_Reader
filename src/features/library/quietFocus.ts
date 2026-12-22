/**
 * Focus given by the app, not asked for: the keyboard starts here, but the ring waits for the first
 * key, so nothing looks pressed when a screen opens. See `[data-quiet]` in LibraryView.module.css.
 */
export function quietFocus(el: HTMLElement | null | undefined): void {
  if (!el) return;
  el.dataset.quiet = '';
  const loud = () => {
    delete el.dataset.quiet;
    window.removeEventListener('keydown', loud, true);
    el.removeEventListener('blur', loud);
  };
  window.addEventListener('keydown', loud, true);
  el.addEventListener('blur', loud);
  el.focus({ preventScroll: true });
}
