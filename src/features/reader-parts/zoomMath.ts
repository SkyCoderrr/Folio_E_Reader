/** Pure geometry of the image viewer. Offsets are the image centre relative to the stage centre. */
export interface Size {
  width: number;
  height: number;
}
export interface View {
  /** Display px per image px. */
  scale: number;
  x: number;
  y: number;
}

/** Whole image visible; pictures smaller than the stage stay at their own size, drawings fill it. */
export function fitScale(image: Size, stage: Size, vector = false): number {
  const s = Math.min(stage.width / image.width, stage.height / image.height);
  if (!Number.isFinite(s) || s <= 0) return 1;
  return vector ? s : Math.min(1, s);
}

/** Always enough zoom to read small print: 4x the real pixels or 6x the fitted size. */
export const maxScale = (fit: number): number => Math.max(4, fit * 6);

/** No side of the image comes further in than the stage edge; a smaller image stays centred. */
export function clampView(view: View, image: Size, stage: Size): View {
  const limit = (size: number, room: number) => Math.max(0, (size * view.scale - room) / 2);
  const mx = limit(image.width, stage.width);
  const my = limit(image.height, stage.height);
  return {
    scale: view.scale,
    x: Math.min(mx, Math.max(-mx, view.x)) || 0,
    y: Math.min(my, Math.max(-my, view.y)) || 0,
  };
}

/** Zooms to `scale` keeping the image point under (px, py), relative to the stage centre, still. */
export function zoomAt(
  view: View,
  scale: number,
  px: number,
  py: number,
  image: Size,
  stage: Size,
  fit = fitScale(image, stage),
): View {
  const next = Math.min(maxScale(fit), Math.max(fit, scale));
  const k = next / view.scale;
  return clampView({ scale: next, x: px - (px - view.x) * k, y: py - (py - view.y) * k }, image, stage);
}
