/** From the window's edge, and from the point. */
export const EDGE_PX = 4;
export const OFFSET_PX = 2;

/** Neither above nor below `y` is there room for a menu this high. */
export const tooHigh = (height: number, y: number, windowHeight: number): boolean =>
  height > Math.max(y, windowHeight - y) - OFFSET_PX - EDGE_PX - 2; // it flips 2 px early
