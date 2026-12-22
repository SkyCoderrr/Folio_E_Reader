import { invoke } from '../ipc/commands';

/** What the native window parts show; they start as the shell, which is what tokens.css says. */
let shown: string | undefined;
let sending = false;

const surface = () => getComputedStyle(document.documentElement).getPropertyValue('--surface-0').trim();

/**
 * The native frame, and what shows at the edges while the window is resized, take the colour of the
 * title bar. Call before the tokens on the document change. The new colour is read when the caller
 * is done: a switch takes the old theme away before it sets the new one, and the shell colour in
 * between must not reach the window.
 */
export function windowFollowsTokens(): void {
  shown ??= surface();
  queueMicrotask(() => void send());
}

/** One call at a time, so the last colour wins; what comes in meanwhile (a colour slider) is skipped. */
async function send(): Promise<void> {
  if (sending) return;
  sending = true;
  for (let color = surface(); color && color !== shown; color = surface()) {
    shown = color;
    try {
      await invoke('window_set_background', { color });
    } catch {
      // Only the edges of the window keep their old colour; nothing the reader can do about it.
    }
  }
  sending = false;
}
