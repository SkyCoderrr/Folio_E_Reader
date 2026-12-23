import type { ActionId, Keybindings } from '@contract/types';

export type Scope = 'panel' | 'leave' | 'reader.autoscroll' | 'reader' | 'library' | 'app' | 'global';
export const SCOPE_PRIORITY: Scope[] = [
  'panel',
  'leave',
  'reader.autoscroll',
  'reader',
  'library',
  'app',
  'global',
];
export const DEFAULT_KEYMAP: Partial<Record<ActionId, string[]>> = {
  'scroll.down': ['ArrowDown'],
  'scroll.up': ['ArrowUp'],
  'page.next': ['PageDown', 'Space', 'ArrowRight'],
  'page.prev': ['PageUp', 'Shift+Space', 'ArrowLeft'],
  'chapter.start': ['Home'],
  'chapter.end': ['End'],
  'book.start': ['Ctrl+Home'],
  'book.end': ['Ctrl+End'],
  'toc.toggle': ['T'],
  'bookmarks.show': ['Ctrl+B'],
  'notes.show': ['N'],
  'bookmark.toggle': ['Ctrl+D'],
  'appearance.toggle': ['A'],
  'chrome.toggle': ['H'],
  'fullscreen.toggle': ['F11'],
  'font.increase': ['Ctrl+Equal', 'Ctrl+NumpadAdd'],
  'font.decrease': ['Ctrl+Minus'],
  'font.reset': ['Ctrl+0'],
  'layout.toggleFlow': ['M'],
  'layout.togglePages': ['D'],
  'autoscroll.toggle': ['S'],
  'book.close': ['Ctrl+W'],
  dismiss: ['Escape'],
  'search.open': ['Ctrl+F'],
  'history.back': ['Alt+ArrowLeft'],
  'history.forward': ['Alt+ArrowRight'],
  'position.goto': ['Ctrl+G'],
  'annotation.highlight': ['Ctrl+Shift+H'],
  'annotation.note': ['Ctrl+Shift+N'],
  'autoscroll.pause': ['Space'],
  'autoscroll.faster': ['Equal'],
  'autoscroll.slower': ['Minus'],
  'library.import': ['Ctrl+O'],
  'library.search': ['Ctrl+F'],
  'library.viewGrid': ['Ctrl+1'],
  'library.viewList': ['Ctrl+2'],
  'library.open': ['Enter'],
  'library.remove': ['Delete'],
  'library.selectAll': ['Ctrl+A'],
  'settings.open': ['Ctrl+Comma'],
  'app.quit': ['Ctrl+Q'],
};
/**
 * Reader actions that stay live while a panel is open or focus is on a control (the 'panel' scope):
 * they change the chrome or the layout, mark the place or open/retrace a jump, never page or scroll the
 * text, and never use Space/Enter/bare arrows.
 */
export const CHROME_ACTIONS: ReadonlySet<ActionId> = new Set<ActionId>([
  'bookmark.toggle',
  'toc.toggle',
  'bookmarks.show',
  'notes.show',
  'appearance.toggle',
  'chrome.toggle',
  'font.increase',
  'font.decrease',
  'font.reset',
  'layout.toggleFlow',
  'layout.togglePages',
  'book.close',
  'search.open',
  'history.back',
  'history.forward',
  'position.goto',
  'annotation.highlight',
  'annotation.note',
]);
/**
 * They belong to the book, which has its own way to go back and to be left, and lead back from every
 * other screen as well (the 'leave' scope, navigation.ts).
 */
const LEAVES: ReadonlySet<ActionId> = new Set<ActionId>(['book.close', 'history.back']);
/** Whether `action` is routed in `scope` ('panel' and 'leave' carry a part of the reader's actions). */
export function inScope(action: ActionId, scope: Scope): boolean {
  if (scope === 'panel') return CHROME_ACTIONS.has(action);
  if (scope === 'leave') return LEAVES.has(action);
  return actionScope(action) === scope;
}
/** Where the action belongs: the shortcut editor groups by it. Where it works as well: worksIn. */
export function actionScope(action: ActionId): Scope {
  if (['autoscroll.pause', 'autoscroll.faster', 'autoscroll.slower'].includes(action))
    return 'reader.autoscroll';
  if (action.startsWith('library.')) return 'library';
  if (['dismiss', 'settings.open', 'app.quit', 'fullscreen.toggle'].includes(action)) return 'app';
  return 'reader';
}
export function eventChord(e: KeyboardEvent): string {
  const code = e.code.replace(/^Key([A-Z])$/, '$1').replace(/^Digit([0-9])$/, '$1');
  return `${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${code}`;
}
/** Whether the action works where those of `place` do: an app-wide one everywhere. */
export function worksIn(action: ActionId, place: Scope): boolean {
  const own = actionScope(action);
  return own === place || own === 'app' || (place === 'library' && LEAVES.has(action));
}
/** Whether two actions can be meant by the same key press. */
export function actionsMeet(a: ActionId, b: ActionId): boolean {
  return worksIn(a, actionScope(b)) || worksIn(b, actionScope(a));
}
/**
 * The chords in use: those the user set, and the defaults of the other actions. A default gives way
 * to the user's own choice, so a shortcut that arrives with an update never takes over one in use.
 */
export function effectiveKeymap(overrides: Keybindings = {}) {
  const own = (Object.entries(overrides) as [ActionId, string[]][]).filter(([action]) => action in DEFAULT_KEYMAP);
  const free = Object.fromEntries(
    (Object.entries(DEFAULT_KEYMAP) as [ActionId, string[]][]).map(([action, chords]) => {
      const taken = own
        .filter(([other]) => other !== action && actionsMeet(other, action))
        .flatMap(([, theirs]) => theirs);
      return [action, chords.filter((chord) => !taken.includes(chord))];
    }),
  );
  // Ignore retired actions in older saved settings after the contract 0.2.1 removal.
  return Object.fromEntries(
    Object.entries({ ...free, ...overrides }).filter(
      ([action]) => action !== 'chapter.next' && action !== 'chapter.prev',
    ),
  );
}
/** The actions that have this chord, whichever of them the place in front of the reader has. */
export function actionsOf(chord: string, overrides?: Keybindings): ActionId[] {
  return (Object.entries(effectiveKeymap(overrides)) as [ActionId, string[]][])
    .filter(([, chords]) => chords.includes(chord))
    .map(([action]) => action);
}
