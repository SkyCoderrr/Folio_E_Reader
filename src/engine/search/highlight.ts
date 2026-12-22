/**
 * Paints search matches in a section document with the CSS Custom Highlight API: no element is
 * inserted, so text offsets, layout and the page's own selection stay untouched.
 */
import { contrast, farthest, mix, parseHex, readable, toHex } from '../style/color';
import { buildSectionText, type SectionText } from '../renderers/flow/sectionText';
import { locateOffset } from '../renderers/flow/textOffsets';

const CURRENT = 'folio-search-current';
const OTHERS = 'folio-search-other';
const STYLE_ID = 'er-search';

export interface TextSpan {
  /** UTF-16 offset in the section text (= Locator.charOffset). */
  charOffset: number;
  length: number;
}

export interface SearchPaint {
  current: TextSpan | null;
  /** Further matches in the section, painted fainter. */
  others?: readonly TextSpan[];
  colors: MarkColors;
}

/** CSS colours of the marks (searchMarks). */
export interface MarkColors {
  current: string;
  others: string;
  /** The line under the current match, and the one over it. */
  underline: string;
  /** The text on the current match, and on the others. */
  ink: string;
  othersInk: string;
}

const CURRENT_TINT = 45;
const FAINTEST = 4;
/** How much of the text's own contrast a mark may cost, where that contrast is low already. */
const KEEP = 0.75;

/**
 * Marks for a reading theme: tints of its accent, which text in its own colour stays readable on.
 * An accent that is too close to the text or to the page gives a fainter tint, or a clearer one.
 * They are mixed with the page here, not by the browser: a match can lie in a highlight
 * (annotations/paint.ts), and two tints on top of each other would leave the text unreadable.
 */
export function searchMarks(theme: { background: string; text: string; accent: string }): MarkColors {
  const [page, text, chosen] = [theme.background, theme.text, theme.accent].map(parseHex);
  if (!page || !text || !chosen) throw new Error('A reading theme has #RRGGBB colours');
  const accent = readable(chosen, [page], 3, farthest(page));
  const enough = Math.min(4.5, contrast(text, page) * KEEP);
  const at = (percent: number) => toHex(mix(page, accent, percent / 100));
  // Each on its own: a fainter tint can lie closer to the text than a strong one that is past it.
  const clear = (tint: number) => {
    while (tint > FAINTEST && contrast(text, parseHex(at(tint))!) < enough) tint--;
    return tint;
  };
  const tint = clear(CURRENT_TINT);
  const current = at(tint);
  const others = at(clear(Math.round(tint / 2)));
  // The rest of the way is the text's: a dim theme (Night) has none to spare for a mark.
  const inkOn = (mark: string) => {
    const under = parseHex(mark)!;
    return toHex(readable(text, [under], 4.5, farthest(under)));
  };
  const underFill = parseHex(current)!;
  const line = readable(accent, [page, underFill], 3, farthest(underFill));
  return { current, others, underline: toHex(line), ink: inkOn(current), othersInk: inkOn(others) };
}

interface HighlightWindow {
  Highlight?: new (...ranges: Range[]) => { priority: number };
  CSS?: { highlights?: Map<string, unknown> };
}

/** The exact range of `span`; its end stays in the text node of the last character. */
export function spanRange(doc: Document, text: SectionText, span: TextSpan): Range | null {
  if (span.length <= 0 || span.charOffset < 0 || span.charOffset >= text.total) return null;
  const from = locateOffset(text, span.charOffset);
  const last = locateOffset(text, Math.min(text.total, span.charOffset + span.length) - 1);
  if (!from || !last) return null;
  const range = doc.createRange();
  range.setStart(text.nodes[from.node]!, from.inner);
  range.setEnd(text.nodes[last.node]!, last.inner + 1);
  return range;
}

/**
 * Replaces whatever was painted in `doc`. Call again after a section is mounted anew: highlights
 * belong to the document. Returns false where the browser has no highlight support.
 */
export function paintSearchHits(
  doc: Document,
  paint: SearchPaint,
  text: SectionText = buildSectionText(doc),
): boolean {
  clearSearchHits(doc);
  const win = doc.defaultView as unknown as HighlightWindow | null;
  const registry = win?.CSS?.highlights;
  if (!win?.Highlight || !registry) return false;
  const ranges = (spans: readonly TextSpan[]) =>
    spans.map((s) => spanRange(doc, text, s)).filter((r) => r !== null);
  const current = paint.current ? ranges([paint.current]) : [];
  const others = ranges(
    (paint.others ?? []).filter((s) => s.charOffset !== paint.current?.charOffset),
  );
  if (!current.length && !others.length) return true;
  if (others.length) registry.set(OTHERS, new win.Highlight(...others));
  if (current.length) {
    const highlight = new win.Highlight(...current);
    highlight.priority = 1;
    registry.set(CURRENT, highlight);
  }
  const style = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
  style.id = STYLE_ID;
  // The colour of the text, also for links: it is the one the tints were made for. The lines mark the
  // current match without relying on colour alone. A line below is also how a highlight shows that it
  // has a note (annotations/paint.ts), sometimes in nearly this colour: only a match has one above.
  const { others: faint, current: clear, underline, ink, othersInk } = paint.colors;
  style.textContent =
    `::highlight(${OTHERS}) { background-color: ${faint}; color: ${othersInk}; }\n` +
    `::highlight(${CURRENT}) { background-color: ${clear}; color: ${ink}; ` +
    `text-decoration: underline overline 2px ${underline}; }`;
  // First in <head>: the renderers keep their own style elements last.
  (doc.head ?? doc.documentElement).prepend(style);
  return true;
}

export function clearSearchHits(doc: Document): void {
  const registry = (doc.defaultView as unknown as HighlightWindow | null)?.CSS?.highlights;
  registry?.delete(CURRENT);
  registry?.delete(OTHERS);
  doc.getElementById(STYLE_ID)?.remove();
}
