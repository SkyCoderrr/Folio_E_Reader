/** What Folio draws on the book page itself: search marks, and the notice for a missing chapter. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { noteMarks } from '../annotations/colors';
import { placeholderCss } from '../renderers/paged/placeholderFrame';
import { searchMarks } from '../search/highlight';
import { contrast, mix, parseHex } from './color';
import { compileStyle } from './compileStyle';
import { BUILTIN_PRESETS, DEFAULT_READING_STYLE } from './readingStyle';

type Theme = { background: string; text: string; accent: string };
const EXTREMES = ['#000000', '#FFFFFF', '#777777', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#1B2A49', '#F3EAD7'];
const THEMES: Theme[] = [
  ...BUILTIN_PRESETS.map((p) => p.style.colors),
  ...EXTREMES.flatMap((background) => EXTREMES.flatMap((text) => EXTREMES.map((accent) => ({ background, text, accent })))),
];
const rgb = (hex: string) => parseHex(hex)!;
const name = (t: Theme) => `${t.background} ${t.text} ${t.accent}`;
/** A colour of #RRGGBB or #RRGGBBAA over what is below it. */
const over = (below: string, color: string) =>
  mix(rgb(below), rgb(color), color.length > 7 ? parseInt(color.slice(7), 16) / 255 : 1);
const selected = (t: Theme & { selection?: string }) => {
  const colors = { ...DEFAULT_READING_STYLE.colors, ...t, selection: t.selection ?? `${t.accent}52` };
  const [, on, ink] = /::selection \{ background-color: (#\w+) !important; color: (#\w+)/.exec(compileStyle({ ...DEFAULT_READING_STYLE, colors }).css)!;
  return { on: on!, ink: ink! };
};

describe('search marks', () => {
  it('leave the text readable on them, or cost it at most a quarter of a contrast that was low already', () => {
    const bad = THEMES.filter((t) => {
      const plain = contrast(rgb(t.text), rgb(t.background));
      const { current, others } = searchMarks(t);
      // A theme with text that cannot be told from its page has nothing to protect.
      if (plain < 1.5) return false;
      return [current, others].some((m) => contrast(rgb(t.text), over(t.background, m)) < Math.min(4.5, plain * 0.75) - 0.01);
    });
    expect(bad.map(name)).toEqual([]);
  });

  it('and the selection have readable text, on the page and in a highlight of every colour', () => {
    const bad: string[] = [];
    for (const t of THEMES) {
      const { current, others, ink, othersInk } = searchMarks(t);
      const marks = { current: { on: current, ink }, others: { on: others, ink: othersInk }, selection: selected(t) };
      for (const below of [t.background, ...Object.values(noteMarks(t)).map((m) => m.fill)])
        for (const [what, mark] of Object.entries(marks))
          if (contrast(rgb(mark.ink), over(below, mark.on)) < 4.45) bad.push(`${what} on ${below}, ${name(t)}`);
    }
    expect(bad).toEqual([]);
  });
  it('leave the text its own colour where that is readable', () => {
    for (const { text, background, accent, selection } of BUILTIN_PRESETS.map((p) => p.style.colors).slice(0, 2)) {
      const { ink, othersInk } = searchMarks({ text, background, accent });
      expect([ink, othersInk]).toEqual([text.toLowerCase(), text.toLowerCase()]);
      expect(selected({ text, background, accent, selection }).ink).toBe(text.toLowerCase());
    }
  });

  it('underline the current match at 3:1 on the page and on its own tint, and follow the accent', () => {
    const faint = THEMES.filter((t) => {
      const { underline, current } = searchMarks(t);
      return [t.background, current].some((on) => contrast(rgb(underline), rgb(on)) < 3);
    });
    expect(faint.map(name)).toEqual([]);
    const [dark, , light] = BUILTIN_PRESETS.map((p) => p.style.colors);
    expect(searchMarks(dark!).underline).toBe(dark!.accent.toLowerCase());
    expect(searchMarks(light!).underline).toBe(light!.accent.toLowerCase());
  });
});

describe('the notice for a chapter that cannot be displayed', () => {
  const notice = ({ background, text }: Theme) =>
    compileStyle({ ...DEFAULT_READING_STYLE, colors: { ...DEFAULT_READING_STYLE.colors, background, text } });

  it('is readable on every page colour, also where the text of the book is not', () => {
    const bad = THEMES.filter((t) => {
      const { text, quiet, mark } = notice(t).notice;
      const on = (c: string) => contrast(rgb(c), rgb(t.background));
      return on(text) < 4.5 || on(quiet) < 4.5 || on(mark) < 3;
    });
    expect(bad.map(name)).toEqual([]);
  });

  it('keeps the text colour of a readable theme', () => {
    for (const { style } of BUILTIN_PRESETS) expect(compileStyle(style).notice.text).toBe(style.colors.text.toLowerCase());
  });

  it('puts nothing behind the label of its button: there may be no contrast to spare', () => {
    // #767676 with white text: 4.54:1, so any tint would take it below what can be read.
    for (const file of ['flow/failedNotice.ts', 'paged/placeholderFrame.ts']) {
      const source = readFileSync(new URL(`../renderers/${file}`, import.meta.url), 'utf8');
      expect(source.match(/button[^{}]*\{[^}]*(?:background(?:-color)?: (?!transparent)|opacity)[^}]*\}/g), file).toBeNull();
      expect(source, file).toMatch(/button\S*:hover \{ border-color/);
    }
  });

  it('reaches the page that stands in for the chapter', () => {
    const style = notice({ background: '#FFFFFF', text: '#FFFF00', accent: '#FFFF00' });
    expect(placeholderCss(style)).toContain(`color: ${style.notice.text} !important`);
    expect(placeholderCss(style)).toContain(`:is(#er-help, button:disabled) { color: ${style.notice.quiet} !important; }`);
  });
});

it('reads hex colours, and nothing else', () => {
  expect(parseHex('#fff')).toEqual([255, 255, 255]);
  expect(parseHex('#D9A55B52')).toEqual([217, 165, 91]);
  for (const bad of ['', '#12', '#12345', '#1234567', 'red', 'rgb(0,0,0)']) expect(parseHex(bad)).toBeNull();
});
