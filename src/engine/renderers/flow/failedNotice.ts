/**
 * Fills the slot of a chapter that could not be loaded or rendered: says so and offers to try again.
 * Host DOM in the reading colours (the slot inherits them from the scroller), app font.
 */
export const NOTICE_HEIGHT_PX = 240;

const CSS = `
.er-missing {
  box-sizing: border-box; height: ${NOTICE_HEIGHT_PX}px; padding: 0 16px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;
  font-family: var(--font-ui, system-ui, sans-serif); color: var(--er-text);
}
.er-missing p { margin: 0; }
.er-missing-title { font-size: 18px; line-height: 24px; font-weight: 600; }
.er-missing-help { max-width: 380px; margin-top: 8px !important; font-size: 14px; line-height: 20px; color: var(--er-text-2); }
.er-missing button {
  height: 32px; margin-top: 20px; padding: 0 16px; font: inherit; font-size: 14px; line-height: 20px;
  color: inherit; background: transparent; border-radius: 6px;
  border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
}
/* No fill: the label may have no contrast to spare on this page. */
.er-missing button:hover { border-color: color-mix(in srgb, currentColor 65%, transparent); }
.er-missing button:active { border-color: currentColor; }
.er-missing button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
`;

export function failedNotice(onRetry: () => void): HTMLDivElement {
  const box = document.createElement('div');
  box.className = 'er-missing';
  const style = document.createElement('style');
  style.textContent = CSS;
  const line = (className: string, text: string): HTMLParagraphElement => {
    const p = document.createElement('p');
    p.className = className;
    p.textContent = text;
    return p;
  };
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = 'Try again';
  retry.addEventListener('click', (e) => {
    e.stopPropagation(); // not a click on the page
    // The button goes away with the notice; keep the keyboard on the reading surface.
    if (box.contains(document.activeElement)) box.parentElement?.closest<HTMLElement>('[tabindex]')?.focus({ preventScroll: true });
    onRetry();
  });
  box.append(
    style,
    line('er-missing-title', 'This chapter could not be displayed'),
    line('er-missing-help', 'Its file may be missing from the book or damaged. Scroll on to keep reading, or try again.'),
    retry,
  );
  return box;
}
