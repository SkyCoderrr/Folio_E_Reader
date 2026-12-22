export type SidebarMode = 'overlay' | 'push';
export const SIDEBAR_PUSH_MIN_WIDTH = 1280;
/** Mode for a given window width (>= 1280 pushes the text column, below floats over the text). */
export const sidebarModeFor = (windowWidth: number): SidebarMode =>
  windowWidth >= SIDEBAR_PUSH_MIN_WIDTH ? 'push' : 'overlay';
