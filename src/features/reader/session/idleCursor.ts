import { watchFrames } from './frameWatch';

/**
 * Calls `moved` when the pointer is moved or pressed, over the app or over the book. Text that moves
 * under a resting pointer sends the same events: they come from the same point of the screen.
 */
export function watchPointer(host: HTMLElement, moved: () => void): () => void {
  let at = '';
  const onEvent = (e: Event): void => {
    const { type, screenX, screenY } = e as PointerEvent;
    const now = `${screenX},${screenY}`;
    if (type === 'pointerdown' || now !== at) moved();
    at = now;
  };
  const listen = (target: Window | Document): (() => void) => {
    target.addEventListener('pointermove', onEvent);
    target.addEventListener('pointerdown', onEvent, true);
    return () => {
      target.removeEventListener('pointermove', onEvent);
      target.removeEventListener('pointerdown', onEvent, true);
    };
  };
  const stops = [listen(window), watchFrames(host, listen)];
  return () => stops.forEach((stop) => stop());
}

const STYLE_ID = 'er-idle-cursor';

/** Hides the pointer over the text when it has rested for `delayMs`. Only the mouse brings it back. */
export function hideIdleCursor(host: HTMLElement, delayMs: number): () => void {
  let hidden = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const draw = (doc: Document | null): void => {
    if (!doc?.head) return;
    doc.getElementById(STYLE_ID)?.remove();
    if (!hidden) return;
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = '* { cursor: none !important; }';
    doc.head.append(style);
  };
  const set = (next: boolean): void => {
    if (next === hidden) return;
    hidden = next;
    host.style.cursor = hidden ? 'none' : '';
    host.querySelectorAll('iframe').forEach((frame) => draw(frame.contentDocument));
  };
  const show = (): void => {
    clearTimeout(timer);
    set(false);
    timer = setTimeout(() => set(true), delayMs);
  };
  const stops = [
    watchPointer(host, show),
    watchFrames(host, (doc) => {
      draw(doc); // a section that comes in while the pointer rests
      return () => undefined;
    }),
  ];
  show();
  return () => {
    stops.forEach((stop) => stop());
    clearTimeout(timer);
    set(false);
  };
}
