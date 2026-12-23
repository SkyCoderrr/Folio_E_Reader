import { SURFACE_PRESS } from '../engine/input/pressArbiter';

/** Whether what the reader does now is done with a key: the last thing they touched was the keyboard. */
let key = false;
export const byKeyboard = (): boolean => key;
if (typeof document !== 'undefined') {
  window.addEventListener('keydown', () => (key = true), true);
  // The second one: a press inside a book page never reaches this document.
  for (const type of ['pointerdown', SURFACE_PRESS]) window.addEventListener(type, () => (key = false), true);
}
