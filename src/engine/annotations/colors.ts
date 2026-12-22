/**
 * The four highlight colours on a page. A highlight is a tint that the text, in the colour the reader
 * chose, can still be read on (4.5:1), so each theme needs tints of its own: pale ones on a light
 * page, deep ones on a dark page. They are set in OKLCH, relative to the lightness of the page.
 *
 * The four also differ in lightness, not only in hue, so that they can be told apart with any kind of
 * colour blindness (colors.test.ts simulates the three). On a page with little contrast there is no
 * room for that: there the names of the colours, in every tooltip, have to do.
 */
import type { AnnotationColor } from '@contract/types';
import { contrast, farthest, luminance, parseHex, readable, toHex, type Rgb } from '../style/color';

export interface NoteMark {
  /** Behind the text. */
  fill: string;
  /** The text on it: in the colour the reader chose, unless that cannot be read on any tint. */
  ink: string;
  /** The line under a highlight that has a note: 3:1 on the page and on the fill. */
  line: string;
}
export type NoteMarks = Record<AnnotationColor, NoteMark>;

/** Lightness against the page, chroma, hue. */
type Tint = [lightness: number, chroma: number, hue: number];
const ON_LIGHT: Record<AnnotationColor, Tint> = {
  amber: [-0.06, 0.105, 92],
  green: [-0.085, 0.09, 158],
  blue: [-0.14, 0.08, 250],
  rose: [-0.165, 0.085, 8],
};
const ON_DARK: Record<AnnotationColor, Tint> = {
  amber: [0.23, 0.07, 85],
  green: [0.13, 0.075, 155],
  blue: [0.19, 0.1, 262],
  rose: [0.17, 0.115, 354],
};
const LINE_CHROMA = 0.13;

const TEXT_CONTRAST = 4.5 * 1.01;
const LINE_CONTRAST = 3 * 1.01;
/** As far as a tint goes past the page, away from the text, on a page the text is hard to read on. */
const FURTHEST = 0.3;
const STEP = 0.005;
/**
 * No step of lightness can be seen from black: the tints of a darker page are made as for this one.
 * The green, the darkest of them, has 1.25:1 to a black page then.
 */
const DARKEST = 0.105;
/**
 * Where nothing makes the text readable (grey on white), a tint may cost this much of its contrast,
 * and the text on it is written stronger.
 */
const KEEP = 0.85;

export function noteMarks(theme: { background: string; text: string }): NoteMarks {
  const page = parseHex(theme.background);
  const text = parseHex(theme.text);
  if (!page || !text) throw new Error('A reading theme has #RRGGBB colours');
  const dark = luminance(page) < luminance(text) || (luminance(page) === luminance(text) && luminance(page) < 0.18);
  const base = dark ? Math.max(DARKEST, lightness(page)) : lightness(page);
  const mark = ([shift, chroma, hue]: Tint): NoteMark => {
    // Toward the page, and past it if need be, until the text is readable: the further, the more.
    const away = Math.sign(shift);
    const steps = Math.ceil((shift * away + FURTHEST) / STEP) - 1;
    const at = (n: number) => fromLch(Math.min(1, Math.max(0, base + shift - n * away * STEP)), chroma, hue);
    const reaching = (enough: number): Rgb => {
      let [lo, hi] = [0, steps];
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (contrast(text, at(mid)) >= enough) hi = mid;
        else lo = mid + 1;
      }
      return at(lo);
    };
    const best = contrast(text, at(steps));
    const fill = reaching(best >= TEXT_CONTRAST ? TEXT_CONTRAST : best * KEEP);
    const line = fromLch(dark ? 0.72 : 0.5, LINE_CHROMA, hue);
    return {
      fill: toHex(fill),
      ink: toHex(readable(text, [fill], 4.5, farthest(fill))),
      line: toHex(readable(line, [page, fill], LINE_CONTRAST, farthest(fill))),
    };
  };
  const tints = dark ? ON_DARK : ON_LIGHT;
  return {
    amber: mark(tints.amber),
    green: mark(tints.green),
    blue: mark(tints.blue),
    rose: mark(tints.rose),
  };
}

const toLinear = (v: number) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const toByte = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** OKLab lightness, 0..1. */
function lightness(c: Rgb): number {
  const [r, g, b] = c.map(toLinear) as [number, number, number];
  return (
    0.2104542553 * Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) +
    0.793617785 * Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) -
    0.0040720468 * Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  );
}

/** With as much of the chroma as a screen can show at that lightness. */
function fromLch(l: number, chroma: number, hue: number): Rgb {
  const angle = (hue * Math.PI) / 180;
  for (let c = chroma; ; c -= 0.004) {
    const a = Math.max(0, c) * Math.cos(angle);
    const b = Math.max(0, c) * Math.sin(angle);
    const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [
      4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
      -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
      -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
    ];
    if (c <= 0 || rgb.every((v) => v >= -1e-4 && v <= 1.0001))
      return parseHex(toHex(rgb.map((v) => toByte(Math.min(1, Math.max(0, v)))) as unknown as Rgb))!;
  }
}
