/** The panel in the overlay store. */
export const APPEARANCE = 'reader.appearance';
/** Narrowest text column worth judging a margin or a line width in, beside the open panel. */
export const PANEL_PUSH_MIN_WIDTH = 800;

/**
 * How the Appearance panel sits in the window: beside the text, which moves over for it, or, when
 * too little text would be left, as a sheet over the lower half. Either way the text being adjusted
 * stays in view. appearance.module.css has the matching media query.
 */
export const panelModeFor = (windowWidth: number): 'push' | 'sheet' =>
  windowWidth >= PANEL_PUSH_MIN_WIDTH ? 'push' : 'sheet';
