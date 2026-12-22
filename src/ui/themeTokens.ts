/**
 * The colours of the interface, derived from the three colours of a reading theme. This is the one
 * place that decides them: tokens.css holds what it returns for the built-in Dark theme (the look of
 * the library), and useThemeTokens puts what it returns for the open book's theme on the document.
 *
 * What it promises for ANY three colours, however badly chosen (themeTokens.test.ts lists the pairs
 * and tries thousands of themes):
 *  - text (--text-*, --accent-text, --danger-text) has 4.5:1 on every surface it is used on, with
 *    hover, selected and other tints on top;
 *  - marks, focus rings and fills (--accent, --danger) have 3:1 on every surface, and so have the
 *    outlines of fields and disabled icons (--quiet-mark), but no more than that;
 *  - the text on an accent, danger or close button has 4.5:1;
 *  - a highlight colour in the interface (--note-*-line) has 3:1. --note-* is the tint on the page.
 * A colour that falls short moves toward black or white only as far as it must. The page keeps the
 * chosen colours (--page-bg and the reading style); what the interface writes on it is --page-*.
 */
import {
  BLACK,
  WHITE,
  contrast,
  faded,
  farthest,
  luminance,
  mix,
  parseHex,
  readable,
  toHex,
  type Rgb,
} from '../engine/style/color';
import { noteMarks } from '../engine/annotations/colors';

const TEXT_CONTRAST = 4.5;
const MARK_CONTRAST = 3;
/** Kept above the promise: the browser rounds composited tints its own way. */
const TEXT = TEXT_CONTRAST * 1.01;
const MARK = MARK_CONTRAST * 1.01;

/** Semantic colours: their hue stays, their lightness follows the surfaces. */
const DANGER: Rgb = [229, 72, 77];
const CLOSE: Rgb = [196, 43, 28];

const ACCENT_TINT = 0.18;
const DANGER_TINT = 0.16;

/** The empty part of a slider beside what it lies on: seen, and quieter than the filled part. */
const TRACK_CONTRAST = 1.45;
/** A menu on a page so dark that its shadow cannot be seen has to be lighter than the page. */
const FLOAT_CONTRAST = 1.12;
const SHADOW_SEEN = 1.06;
const SHADOW = 0.4;

export type ThemeTokens = Record<`--${string}`, string>;

const alpha = ([r, g, b]: Rgb, a: number) =>
  `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)} / ${Math.round(a * 1000) / 1000})`;

/** Dark interface: the text says so if it is readable at all, else the background does. */
function isDark(bg: Rgb, text: Rgb): boolean {
  if (contrast(bg, text) >= TEXT_CONTRAST) return luminance(bg) < luminance(text);
  return farthest(bg) === WHITE;
}

/**
 * A fill that stands out from the surfaces and carries text: white where a small change allows it,
 * else whatever works.
 */
function fill(base: Rgb, surfaces: readonly Rgb[], end: Rgb): { fill: Rgb; ink: Rgb } {
  const stands = (c: Rgb) => surfaces.every((s) => contrast(c, s) >= MARK);
  for (let t = 0; t <= 0.4; t += 0.02)
    for (const to of [BLACK, WHITE]) {
      const c = parseHex(toHex(mix(base, to, t)))!;
      if (stands(c) && contrast(c, WHITE) >= TEXT_CONTRAST) return { fill: c, ink: WHITE };
    }
  const c = readable(base, surfaces, MARK, end);
  return { fill: c, ink: farthest(c) };
}

/**
 * What a dark interface lightens with: white, on a clearly coloured background with some of its hue,
 * since plain white greys a blue or a green.
 */
function light(page: Rgb): Rgb {
  const high = Math.max(...page);
  const spread = high - Math.min(...page);
  const share = 0.4 * Math.min(1, Math.max(0, (spread - 12) / 48));
  return share ? mix(WHITE, mix(BLACK, page, 255 / high), share) : WHITE;
}

/** Null when a colour is not a hex value: tokens.css applies. */
export function themeTokens(background: string, text: string, accent: string): ThemeTokens | null {
  const page = parseHex(background);
  const chosen = parseHex(text);
  const mark = parseHex(accent);
  if (!page || !chosen || !mark) return null;
  const dark = isDark(page, chosen);
  /** Where text goes to gain contrast, and where surfaces go to give it. */
  const [strong, weak] = dark ? [WHITE, BLACK] : [BLACK, WHITE];
  const pageEnd = farthest(page);
  const pageText = readable(chosen, [page], TEXT, pageEnd);

  // Surfaces: a dark interface rises toward white, a light one sinks toward its text. A background of
  // middling lightness leaves no room for readable text on a hovered row: it gives way first.
  const lift = dark ? light(page) : readable(chosen, [page], TEXT, BLACK);
  let base = page;
  let surfaces: [Rgb, Rgb, Rgb];
  for (let t = 0; ; t += 0.02) {
    base = mix(page, weak, t);
    surfaces = dark
      ? [mix(base, BLACK, 0.26), mix(base, lift, 0.0045), mix(base, lift, 0.049)]
      : [mix(base, WHITE, 0.4), mix(base, lift, 0.035), mix(base, lift, 0.085)];
    if (t >= 0.98 || contrast(mix(surfaces[2], strong, 0.1), strong) >= 5.2) break;
  }
  const [s0, s1, s2] = surfaces.map((s) => parseHex(toHex(s))!) as [Rgb, Rgb, Rgb];
  // Menus, popovers and dialogs. On a very dark page their shadow is black on black.
  const lifted = dark && contrast(page, mix(page, BLACK, SHADOW)) < SHADOW_SEEN;
  let float = s1;
  for (let t = 0; lifted && contrast(float, page) < FLOAT_CONTRAST; t += 0.005)
    float = parseHex(toHex(mix(s1, lift, t)))!;
  const low = [s0, s1, float];
  const all = [...low, s2];

  // Neutral tints: hover, pressed or highlighted.
  const ink = readable(chosen, [s1], TEXT, strong);
  const tint = dark ? lift : ink;
  const [hover, active] = [0.06, 0.1];
  const on = (c: Rgb, a: number, below: readonly Rgb[]) => below.map((s) => mix(s, c, a));
  const neutral = [...all, ...on(tint, hover, all), ...on(tint, active, all)];
  /** A tag, itself tinted, in a row under the pointer. */
  const tagged = on(tint, active, on(tint, hover, low));

  // The accent as a mark, also on the track of a slider; its tint backs off where text would suffer.
  const footer = dark ? s2 : s0;
  let track = s2;
  for (let t = 0.17; t < 0.6; t += 0.01) {
    track = mix(s2, ink, t);
    if ([s1, float, footer].every((s) => contrast(track, s) >= TRACK_CONTRAST)) break;
  }
  const accentMark = readable(mark, [...neutral, track], MARK, strong);
  let accentTint = ACCENT_TINT;
  const tinted = () => {
    const rows = on(accentMark, accentTint, all);
    return [...rows, ...on(tint, active, rows.slice(0, low.length))];
  };
  while (accentTint > 0.02 && tinted().some((s) => contrast(s, strong) < TEXT)) accentTint -= 0.01;
  const danger = fill(DANGER, all, strong);
  let alarmed = on(DANGER, DANGER_TINT, all);
  let dangerTint = DANGER_TINT;
  while (dangerTint > 0.02 && alarmed.some((s) => contrast(s, strong) < TEXT)) {
    dangerTint -= 0.01;
    alarmed = on(DANGER, dangerTint, all);
  }

  const everywhere = [...neutral, ...tagged, ...tinted(), ...alarmed];
  // The quieter colours are measured on what they are used on (themeTokens.test.ts has the list), so
  // that they stay quieter: on a highlighted row a component steps up to the next one.
  const rows = [...all, ...on(tint, hover, low)];
  /** Panels, where the contents list is: it never floats. */
  const shelf = [s0, s1, s2, ...on(tint, hover, [s0, s1])];
  const pressed = on(tint, active, low);
  const selected = on(accentMark, accentTint, low);
  const legible = (c: Rgb, below: readonly Rgb[]) => readable(c, below, TEXT, strong);
  // Brighter than the text of a dark page, but in step with it: soft for someone who reads softly.
  const glow = 0.545 * Math.min(1, (contrast(ink, page) - 2) / 9);
  const text1 = legible(dark ? mix(ink, WHITE, glow) : ink, everywhere);
  const text2 = legible(mix(ink, s1, 0.266), [...rows, ...pressed, ...selected]);

  // Ink on the accent: nearly black or white, with a breath of the accent in it.
  const accentEnd = farthest(accentMark);
  const accentHover = mix(accentMark, accentEnd === WHITE ? BLACK : WHITE, 0.12);
  const accentInk = readable(mix(accentMark, accentEnd, 0.88), [accentMark, accentHover], TEXT, accentEnd);
  const close = fill(CLOSE, [s0], strong);
  const notes = Object.entries(noteMarks({ background, text })).flatMap(([name, { fill: tint, line }]) => [
    [`--note-${name}`, tint],
    [`--note-${name}-line`, toHex(readable(parseHex(line)!, [...rows, ...pressed, ...selected, parseHex(tint)!], MARK, strong))],
  ]);
  const away = (c: { fill: Rgb; ink: Rgb }, t: number) => mix(c.fill, c.ink === WHITE ? BLACK : WHITE, t);

  return {
    'color-scheme': dark ? 'dark' : 'light',
    '--surface-0': toHex(s0),
    '--surface-1': toHex(s1),
    '--surface-2': toHex(s2),
    '--surface-float': toHex(float),
    '--footer-bg': toHex(footer),
    '--border': alpha(tint, dark ? 0.08 : 0.12),
    '--border-strong': alpha(tint, dark ? 0.14 : 0.22),
    '--float-border': alpha(tint, dark ? (lifted ? 0.14 : 0.08) : 0.12),
    '--quiet-mark': toHex(readable(mix(s1, tint, dark ? 0.14 : 0.22), low, MARK, strong)),
    '--text-1': toHex(text1),
    '--text-2': toHex(text2),
    '--text-3': toHex(legible(mix(ink, s1, 0.381), rows)),
    '--toc-read': toHex(legible(mix(ink, s1, dark ? 0.2395 : 0.36), shelf)),
    '--accent': toHex(accentMark),
    '--accent-hover': toHex(accentHover),
    '--accent-ink': toHex(accentInk),
    '--accent-tint': alpha(accentMark, accentTint),
    '--accent-text': toHex(legible(accentMark, [...neutral, ...selected])),
    '--hover-tint': alpha(tint, hover),
    '--active-tint': alpha(tint, active),
    '--track': toHex(track),
    '--danger': toHex(danger.fill),
    '--danger-hover': toHex(away(danger, 0.12)),
    '--on-danger': toHex(danger.ink),
    '--danger-tint': alpha(DANGER, dangerTint),
    '--danger-text': toHex(legible(DANGER, [...rows, ...alarmed.slice(1, low.length)])),
    '--caption-close': toHex(close.fill),
    '--caption-close-pressed': toHex(away(close, 0.2)),
    '--on-caption-close': toHex(close.ink),
    '--scrim': alpha(BLACK, dark ? 0.5 : 0.32),
    '--scrollbar-thumb': alpha(tint, dark ? 0.14 : 0.28),
    '--popover-shadow': `0 8px 24px ${alpha(BLACK, dark ? SHADOW : 0.18)}`,
    '--page-bg': toHex(page),
    '--page-text': toHex(pageText),
    '--page-text-2': toHex(faded(pageText, page, 0.38, TEXT)),
    '--page-accent': toHex(readable(mark, [page], MARK, pageEnd)),
    '--page-accent-text': toHex(readable(mark, [page], TEXT, pageEnd)),
    ...Object.fromEntries(notes),
  } as ThemeTokens;
}
