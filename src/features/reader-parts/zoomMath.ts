/** Pure geometry of the image viewer. Offsets are the image centre relative to the stage centre. */
export interface Size {
  width: number;
  height: number;
}
/** The area pictures are shown in; `bottom` px of it are covered by the toolbar. */
export interface Stage extends Size {
  bottom?: number;
}
export interface View {
  /** Display px per image px. */
  scale: number;
  x: number;
  y: number;
}

/** Air around a fitted picture. */
const MARGIN = 16;

/** Whole image visible; pictures smaller than the stage stay at their own size, drawings fill it. */
export function fitScale(image: Size, stage: Stage, vector = false): number {
  const s = Math.min(
    (stage.width - 2 * MARGIN) / image.width,
    (stage.height - (stage.bottom ?? 0) - 2 * MARGIN) / image.height,
  );
  if (!Number.isFinite(s) || s <= 0) return 1;
  return vector ? s : Math.min(1, s);
}

/** Always enough zoom to read small print: 4x the real pixels or 6x the fitted size. */
export const maxScale = (fit: number): number => Math.max(4, fit * 6);

/**
 * No side of the image comes further in than the edge of the free area; a smaller image stays
 * centred in it. A large one may run on under the toolbar, and its foot can be pulled above it.
 */
export function clampView(view: View, image: Size, stage: Stage): View {
  const bottom = stage.bottom ?? 0;
  const spareX = Math.max(0, (image.width * view.scale - stage.width) / 2);
  const height = image.height * view.scale;
  const free = stage.height - bottom;
  const high = height > free ? (height - stage.height) / 2 : -bottom / 2;
  const low = height > free ? (stage.height - height) / 2 - bottom : -bottom / 2;
  return {
    scale: view.scale,
    x: Math.min(spareX, Math.max(-spareX, view.x)) || 0,
    y: Math.min(high, Math.max(low, view.y)) || 0,
  };
}

/** Zooms to `scale` keeping the image point under (px, py), relative to the stage centre, still. */
export function zoomAt(
  view: View,
  scale: number,
  px: number,
  py: number,
  image: Size,
  stage: Stage,
  fit = fitScale(image, stage),
): View {
  const next = Math.min(maxScale(fit), Math.max(fit, scale));
  const k = next / view.scale;
  return clampView(
    { scale: next, x: px - (px - view.x) * k, y: py - (py - view.y) * k },
    image,
    stage,
  );
}
