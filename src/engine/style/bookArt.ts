/**
 * Pictures with a transparent background were drawn for white paper: black line art and characters
 * set as pictures vanish on a dark page. This finds them from their pixels and marks them for the
 * reading style (compileStyle): plain black ones are inverted, coloured ones get a light plate.
 * Decoding happens off the main thread, and only for formats that can be transparent.
 */
import { MARK } from './bookMarks';

const SIDE = 32;
const MAX_IMAGES = 80;

export type Art = 'ink' | 'plate' | null;

/** `rgba`: pixels of the (shrunken) picture. */
export function classifyArt(rgba: ArrayLike<number>): Art {
  let clear = 0;
  let painted = 0;
  let dark = 0;
  let ink = true;
  const n = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]! / 255;
    if (a < 0.9) clear++;
    if (a < 0.1) continue;
    const hi = Math.max(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
    painted += a;
    if (hi < 110) dark += a;
    if (hi > 96) ink = false;
  }
  if (clear < n * 0.05 || painted === 0) return null;
  if (ink) return 'ink';
  return dark > painted * 0.1 || hasDeepColour(rgba) ? 'plate' : null;
}

/** Saturated dark colours (deep blue, dark red) are as unreadable on a dark page as black. */
function hasDeepColour(rgba: ArrayLike<number>): boolean {
  let deep = 0;
  let painted = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]! / 255;
    if (a < 0.1) continue;
    painted += a;
    if (0.2126 * rgba[i]! + 0.7152 * rgba[i + 1]! + 0.0722 * rgba[i + 2]! < 80) deep += a;
  }
  return deep > painted * 0.1;
}

/** PNG colour types without an alpha channel or a palette cannot be transparent. */
async function mayBeTransparent(blob: Blob): Promise<boolean> {
  if (!/^image\/(png|gif|webp|avif|svg\+xml)/i.test(blob.type)) return false;
  if (!/png/i.test(blob.type)) return true;
  const type = new Uint8Array(await blob.slice(25, 26).arrayBuffer())[0];
  return type !== 0 && type !== 2;
}

async function pixels(img: HTMLImageElement): Promise<ArrayLike<number> | null> {
  const src = img.currentSrc || img.src;
  if (!/^(blob|data):/.test(src)) return null;
  const blob = await (await fetch(src)).blob();
  if (!(await mayBeTransparent(blob))) return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  // Vector pictures cannot be decoded from a blob; the loaded element can be drawn instead.
  if (/svg/i.test(blob.type)) g.drawImage(img, 0, 0, SIDE, SIDE);
  else {
    const bitmap = await createImageBitmap(blob, { resizeWidth: SIDE, resizeHeight: SIDE });
    g.drawImage(bitmap, 0, 0);
    bitmap.close();
  }
  return g.getImageData(0, 0, SIDE, SIDE).data;
}

/** Marks change colours only, never the layout, so they may arrive after the section is shown. */
export async function markBookArt(doc: Document, alive: () => boolean): Promise<void> {
  for (const img of [...doc.images].slice(0, MAX_IMAGES)) {
    try {
      const data = await pixels(img);
      if (!alive()) return;
      const art = data && classifyArt(data);
      if (art) img.setAttribute(MARK.art, art);
    } catch {
      // A picture that cannot be read is shown as it is.
    }
  }
}
