/**
 * Renderer-owned structural CSS for every section document in scroll flow, injected as
 * `<style id="er-base">` just before compileStyle's `<style id="er-style">` (which stays last).
 * It guarantees what the flow layout depends on, regardless of publisher CSS or compileStyle:
 *  - exactly one text column at any width (LM-01), on every element;
 *  - auto-height root so the iframe can be sized to its content (no internal scrolling);
 *  - no html/body margins (the renderer owns geometry, see style/types.ts);
 *  - horizontal writing (vertical-rl books are out of scope for v1 scroll flow, ADR-001);
 *  - media fitted to the column and to one screen height (like foliate-js `setImageSize`);
 *  - blocks with a fixed width in the book never wider than the column (a narrower max-width of
 *    the book's own stays: `:where` gives the rule no weight at all).
 */
export interface FrameCssOptions {
  /** Max media height in px: viewport height minus vertical margins. */
  mediaMaxHeightPx: number;
}

/** Blocks that can carry a width of their own. */
export const BOXES =
  'div, section, article, aside, header, footer, main, nav, figure, figcaption, p, blockquote, center, form, ' +
  'fieldset, ul, ol, dl, li, dt, dd, h1, h2, h3, h4, h5, h6, pre';

export function frameBaseCss(o: FrameCssOptions): string {
  const mediaMax = Math.max(100, Math.round(o.mediaMaxHeightPx));
  return `
html {
  margin: 0 !important; padding: 0 !important; border: 0 !important;
  width: auto !important; height: auto !important; min-height: 0 !important; max-height: none !important;
  overflow: hidden !important; writing-mode: horizontal-tb !important;
  column-count: auto !important; column-width: auto !important;
  -webkit-text-size-adjust: none;
}
body {
  margin: 0 !important; padding: 0 !important; border: 0 !important;
  width: auto !important; height: auto !important; min-height: 0 !important; max-height: none !important;
  overflow: visible !important; writing-mode: horizontal-tb !important;
  overflow-wrap: break-word;
}
*, *::before, *::after {
  scroll-behavior: auto !important; scroll-snap-type: none !important;
  scroll-snap-align: none !important; overflow-anchor: none !important;
  column-count: auto !important; column-width: auto !important; column-span: none !important;
}
img, svg, video, canvas, object, embed {
  max-width: 100% !important; max-height: ${mediaMax}px !important;
  object-fit: contain; box-sizing: border-box; break-inside: avoid;
}
:where(body) :where(${BOXES}, table) { max-width: 100%; }
`;
}

/** Set by wideTables.ts on tables whose columns cannot get narrower than the page. */
export const WIDE_ATTR = 'data-er-wide';
/** Set by wideTables.ts on boxes that the book's own widths push past the edge of the page. */
export const FIT_ATTR = 'data-er-fit';

/**
 * Scroll flow only (paged flow has columns to respect and fits wide content itself): code keeps its
 * line breaks and wraps long lines, a table that is still too wide scrolls sideways inside its own
 * box. The box is the table itself, because a wrapper element would change every CFI after it.
 */
export function flowFrameCss(o: FrameCssOptions): string {
  return `${frameBaseCss(o)}
pre, pre * { white-space: pre-wrap !important; }
pre, code, kbd, samp, tt { overflow-wrap: anywhere !important; }
[${FIT_ATTR}] { max-width: 100% !important; min-width: 0 !important; box-sizing: border-box !important; }
table[${WIDE_ATTR}] {
  display: block !important; width: auto !important; overflow-x: auto !important; overflow-y: hidden !important;
  scrollbar-width: thin; scrollbar-color: color-mix(in srgb, currentColor 35%, transparent) transparent;
}
`;
}
