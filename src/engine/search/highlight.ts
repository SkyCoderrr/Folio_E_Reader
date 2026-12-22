/**
 * Paints search matches in a section document with the CSS Custom Highlight API: no element is
 * inserted, so text offsets, layout and the page's own selection stay untouched.
 */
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
  /** Any CSS colour that works on the reading background: the theme's accent. */
  color: string;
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
  // Text keeps its own colour: a tint is readable on every theme, a solid block is not. The
  // underline marks the current match without relying on colour alone.
  style.textContent =
    `::highlight(${OTHERS}) { background-color: color-mix(in srgb, ${paint.color} 22%, transparent); }\n` +
    `::highlight(${CURRENT}) { background-color: color-mix(in srgb, ${paint.color} 45%, transparent); ` +
    `text-decoration: underline 2px ${paint.color}; }`;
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
