export type SidebarMode = 'overlay' | 'push';
export const SIDEBAR_PUSH_MIN_WIDTH = 1280;
/**
 * Search is used together with the text (Enter goes from match to match), so it moves the text
 * aside as soon as a readable column is left, instead of lying over the matches it finds.
 */
export const SEARCH_PUSH_MIN_WIDTH = 800;
/**
 * Mode for a given window width (>= 1280 pushes the text column, below floats over the text).
 * `searching`: the Search tab is open and no other panel takes room from the text.
 */
export const sidebarModeFor = (windowWidth: number, searching = false): SidebarMode =>
  windowWidth >= (searching ? SEARCH_PUSH_MIN_WIDTH : SIDEBAR_PUSH_MIN_WIDTH) ? 'push' : 'overlay';
