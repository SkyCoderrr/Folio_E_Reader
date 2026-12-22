/** Colour arithmetic for everything that has to stay readable on colours the reader picks. */
export type Rgb = readonly [number, number, number];

export const BLACK: Rgb = [0, 0, 0];
export const WHITE: Rgb = [255, 255, 255];

/** #RGB, #RRGGBB or #RRGGBBAA (the opacity is dropped); null for anything else. */
export function parseHex(input: string): Rgb | null {
  const m = /^#?(?:([0-9a-f]{3})|([0-9a-f]{6})(?:[0-9a-f]{2})?)$/i.exec(input.trim());
  if (!m) return null;
  let h = (m[1] ?? m[2])!;
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

const round = (c: Rgb): Rgb =>
  [0, 1, 2].map((i) => Math.round(Math.min(255, Math.max(0, c[i]!)))) as unknown as Rgb;

export const toHex = (c: Rgb): string =>
  `#${round(c)
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;

/** a mixed toward b by t (0..1) in sRGB, like CSS color-mix(in srgb): also b at opacity t over a. */
export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const linear = (v: number) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

/** WCAG relative luminance, 0..1. */
export const luminance = ([r, g, b]: Rgb): number =>
  0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/** WCAG contrast ratio, 1..21. */
export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Of black and white, the one that stands out more. */
export const farthest = (bg: Rgb): Rgb => (contrast(bg, WHITE) >= contrast(bg, BLACK) ? WHITE : BLACK);

const STEP = 1 / 64;

/**
 * `color` itself where it has `min` contrast on every one of `on`, else moved toward `end` (black or
 * white) only as far as that needs; `end` if nothing before it is enough.
 */
export function readable(color: Rgb, on: readonly Rgb[], min: number, end: Rgb): Rgb {
  // Contrast with a background only depends on its luminance: the extremes speak for all.
  const levels = on.map(luminance);
  const low = Math.min(...levels) + 0.05;
  const high = Math.max(...levels) + 0.05;
  for (let t = 0; t < 1; t += STEP) {
    const candidate = round(mix(color, end, t));
    const l = luminance(candidate) + 0.05;
    if ((l > high ? l / high : l < low ? low / l : 1) >= min) return candidate;
  }
  return end;
}

/** `color` faded toward `bg` by up to `fade`, as far as `min` contrast on `bg` allows. */
export function faded(color: Rgb, bg: Rgb, fade: number, min: number): Rgb {
  for (let t = fade; t > 0; t -= 0.02) {
    const candidate = round(mix(color, bg, t));
    if (contrast(candidate, bg) >= min) return candidate;
  }
  return readable(color, [bg], min, farthest(bg));
}
