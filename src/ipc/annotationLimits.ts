/** Limits of the notes commands (contract/commands.md), in UTF-16 units: `string.length`. */
export const QUOTE_MAX = 4000;
export const CONTEXT_MAX = 64;
export const NOTE_MAX = 20_000;

/**
 * `prefix` and `suffix` for the passage from `start` to `end` in `text`: up to CONTEXT_MAX units on
 * either side, cut between characters. Half an emoji or half a rare Chinese character cannot cross
 * IPC, so do not cut them with a bare `slice`.
 */
export function contextAround(text: string, start: number, end: number): { prefix: string; suffix: string } {
  const cut = (from: number, to: number) =>
    text.slice(from, to).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '');
  return { prefix: cut(Math.max(0, start - CONTEXT_MAX), start), suffix: cut(end, end + CONTEXT_MAX) };
}
