import { describe, expect, it } from 'vitest';
import { ANNOTATION_COLORS } from '@contract/types';
import { contrast, parseHex, type Rgb } from '../style/color';
import { BUILTIN_PRESETS } from '../style/readingStyle';
import { noteMarks } from './colors';

const rgb = (hex: string) => parseHex(hex)!;
const linear = (c: Rgb) => c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
/** OKLab: distances in it are close to how different two colours look. */
function lab([r, g, b]: number[]): number[] {
  const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
  const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
  const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
/** Machado et al. 2009, full severity, in linear RGB. */
const EYES: Record<string, number[][]> = {
  'full colour vision': [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const seen = (hex: string, eye: string) => {
  const c = linear(rgb(hex));
  return lab(EYES[eye]!.map((row) => Math.max(0, row.reduce((sum, k, i) => sum + k * c[i]!, 0))));
};
const apart = (a: string, b: string, eye: string) =>
  Math.hypot(...seen(a, eye).map((v, i) => v - seen(b, eye)[i]!));

const themes = BUILTIN_PRESETS.map(({ name, style }) => ({ name, ...style.colors }));

describe('highlight colours', () => {
  it.each(themes)('keep the text of $name readable, and stand out from the page', ({ background, text }) => {
    for (const color of ANNOTATION_COLORS) {
      const { fill, line } = noteMarks({ background, text })[color];
      expect(contrast(rgb(text), rgb(fill)), `${color} ${fill}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(rgb(line), rgb(fill)), `line of ${color}`).toBeGreaterThanOrEqual(3);
      expect(contrast(rgb(line), rgb(background)), `line of ${color}`).toBeGreaterThanOrEqual(3);
      for (const eye of Object.keys(EYES)) expect(apart(fill, background, eye), `${color}, ${eye}`).toBeGreaterThan(0.05);
    }
  });
  it.each(themes)('can be told apart in $name, also by colour-blind readers', ({ name, background, text }) => {
    const marks = noteMarks({ background, text });
    // 0.02 is a difference one can just see side by side. Night has hardly any room for tints.
    const [clear, enough] = name.startsWith('Night') ? [0.055, 0.02] : [0.09, 0.045];
    for (const eye of Object.keys(EYES))
      ANNOTATION_COLORS.forEach((a, i) =>
        ANNOTATION_COLORS.slice(i + 1).forEach((b) =>
          expect(apart(marks[a].fill, marks[b].fill, eye), `${a} and ${b}, ${eye}`).toBeGreaterThan(
            eye === 'full colour vision' ? clear : enough,
          )));
  });
  it('make text readable where the page itself does not, as far as a tint can', () => {
    for (const [background, text] of [['#808080', '#ffff00'], ['#777777', '#000000'], ['#ffffff', '#6b6b6b'], ['#8a8a8a', '#ffffff']] as const)
      for (const color of ANNOTATION_COLORS)
        expect(contrast(rgb(text), rgb(noteMarks({ background, text })[color].fill)), `${text} on ${background}, ${color}`).toBeGreaterThanOrEqual(4.5);
  });
  it.each(['#000000', '#030303', '#000010'])('can be seen on the black page %s, and told apart', (background) => {
    for (const text of ['#ffffff', '#c0c0c0', '#b0b0b0', '#a0a0a0']) {
      const marks = noteMarks({ background, text });
      for (const color of ANNOTATION_COLORS) {
        const { fill, ink } = marks[color];
        expect(contrast(rgb(fill), rgb(background)), `${color} for ${text}`).toBeGreaterThanOrEqual(1.25);
        expect(contrast(rgb(text), rgb(fill)), `${color} for ${text}`).toBeGreaterThanOrEqual(4.5);
        expect(ink).toBe(text);
      }
      for (const eye of Object.keys(EYES))
        ANNOTATION_COLORS.forEach((a, i) =>
          ANNOTATION_COLORS.slice(i + 1).forEach((b) =>
            expect(apart(marks[a].fill, marks[b].fill, eye), `${a} and ${b}, ${eye}`).toBeGreaterThan(0.02)));
    }
  });
  it('have readable text on them, whatever the colours, and the chosen one where that will do', () => {
    const [grey, solarized, yellow] = [['#ffffff', '#767676'], ['#fdf6e3', '#657b83'], ['#ffffff', '#ffff00']] as const;
    for (const [background, text] of [grey, solarized, yellow, ['#707070', '#808080'], ['#000000', '#404040'], ['#ff0000', '#ff0000']] as const)
      for (const { fill, ink } of Object.values(noteMarks({ background, text })))
        expect(contrast(rgb(ink), rgb(fill)), `${ink} on ${fill}, ${text} on ${background}`).toBeGreaterThanOrEqual(4.5);
    for (const { background, text } of themes)
      for (const { ink } of Object.values(noteMarks({ background, text }))) expect(ink).toBe(text.toLowerCase());
  });
  it('never fail, whatever the colours', () => {
    for (const background of ['#000000', '#ffffff', '#ff0000', '#ffff00', '#808080'])
      for (const text of ['#000000', '#ffffff', '#ffff00', '#808080'])
        for (const { fill, line } of Object.values(noteMarks({ background, text }))) {
          expect(contrast(rgb(text), rgb(fill))).toBeGreaterThanOrEqual(Math.min(4.5, contrast(rgb(text), rgb(background))) * 0.8);
          expect(contrast(rgb(line), rgb(fill))).toBeGreaterThanOrEqual(3);
        }
  });
});
