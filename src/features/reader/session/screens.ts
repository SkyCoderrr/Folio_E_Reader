import type { Locator } from '@contract/types';

/** What one screen of text depends on; the renderer is not asked, so it works for any layout. */
export interface ScreenShape {
  widthPx: number;
  heightPx: number;
  pages: 1 | 2;
  fontSizePx: number;
  lineHeightPx: number;
  /** Minimum gap beside the column, and the widest a column gets (null: as wide as the window). */
  marginXPx: number;
  maxLineWidthPx: number | null;
  /** CJK glyphs are one em wide; Latin text averages a little under half an em per character. */
  cjk: boolean;
}

/** Roughly how many characters fit on one screen (an estimate: never use it to place anything). */
export function screenChars(s: ScreenShape): number {
  const column = Math.max(s.fontSizePx, s.widthPx / s.pages - 2 * s.marginXPx);
  const line = Math.min(column, s.maxLineWidthPx ?? column);
  const perLine = line / (s.fontSizePx * (s.cjk ? 1 : 0.45));
  return Math.max(1, Math.round(perLine * Math.max(1, s.heightPx / s.lineHeightPx) * s.pages));
}

/** Characters between two places. `totalChars` is only needed across sections of an unmeasured book. */
export function charsBetween(a: Locator, b: Locator, totalChars: number): number {
  if (a.globalCharOffset !== null && b.globalCharOffset !== null)
    return Math.abs(a.globalCharOffset - b.globalCharOffset);
  if (a.sectionIndex === b.sectionIndex && a.snippet && b.snippet)
    return Math.abs(a.charOffset - b.charOffset);
  return Math.abs(a.progress - b.progress) * totalChars;
}

export const isCjk = (language: string | null | undefined, sample: string): boolean =>
  /^(zh|ja|ko)/i.test(language ?? '') || /[\u3400-\u9fff]/u.test(sample);
