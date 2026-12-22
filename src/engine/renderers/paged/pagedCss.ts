/**
 * Renderer-owned structural CSS for section documents in paged flow (ADR-004). Starts from the
 * flow base CSS (one column on every descendant, no html/body margins, horizontal writing, media
 * fitting) and turns the ROOT into a fixed-size horizontal multicol container: `cols` columns of
 * exactly textW × textH per view, overflow columns continuing to the right at a constant pitch.
 *
 * The root width is fixed in CSS (not taken from the iframe), so widening the iframe to hold every
 * column never changes the column width. Specificity scheme: `:root:root`
 * (0,2,0) beats compileStyle's `html, body, body * { column-count: 1 !important }` (0,0,1), which
 * still keeps every descendant single-column. One page therefore stays ONE text column at every
 * window width (LM-03, verified at 3440 px in PaginatorRenderer.test.ts).
 */
import { frameBaseCss } from '../flow/frameCss';
import { FIT_ATTR, MATH_ROWS, MATH_TERMS, SOLO_ATTR } from './fitContent';
import type { PagedGeometry } from './pagedMath';

export function pagedFrameCss(g: PagedGeometry): string {
  return `${frameBaseCss({ mediaMaxHeightPx: g.textH })}
:root:root {
  box-sizing: content-box !important;
  margin: 0 !important; padding: 0 !important; border: 0 !important;
  width: ${g.frameW}px !important; min-width: 0 !important; max-width: none !important;
  height: ${g.textH}px !important; min-height: 0 !important; max-height: none !important;
  columns: auto !important;
  column-count: ${g.cols} !important;
  column-width: ${g.textW}px !important;
  column-gap: ${g.colGap}px !important;
  column-fill: auto !important;
  column-rule: none !important;
  overflow: hidden !important;
  touch-action: pan-y !important; /* horizontal swipes turn pages (pagedPointer.ts) */
}
:root > body, :root body *, :root body *::before, :root body *::after {
  columns: auto !important;
  column-count: auto !important;
  column-width: auto !important;
  column-span: none !important;
}
:root > body { height: auto !important; min-height: 0 !important; max-height: none !important; }
:root img, :root svg, :root video, :root canvas, :root object, :root embed {
  max-width: 100% !important; max-height: ${Math.max(16, g.textH)}px !important;
  break-inside: avoid !important;
}
/* Nothing may be wider than its column: the columns sit side by side, so an overflowing line is
   drawn over the text of the next page. Code keeps its line breaks and wraps the long ones; what
   CSS cannot fit is marked by fitContent.ts. Inline code is left alone: its source line breaks
   must not become visible ones. */
:root pre, :root pre * { white-space: pre-wrap !important; overflow-wrap: anywhere !important; }
:root code, :root kbd, :root samp, :root tt { overflow-wrap: anywhere !important; }
:root table { max-width: 100% !important; }
:root td, :root th { overflow-wrap: break-word !important; }
:root [${FIT_ATTR}]:not(math) {
  box-sizing: border-box !important;
  width: auto !important; min-width: 0 !important; max-width: 100% !important;
}
:root [${FIT_ATTR}]:not(pre, pre *) { white-space: normal !important; }
:root table[${FIT_ATTR}] :is(td, th, col, colgroup, td *, th *) {
  width: auto !important; min-width: 0 !important; white-space: normal !important;
}
:root table[${FIT_ATTR}="break"] :is(td, th, td *, th *) { overflow-wrap: anywhere !important; }
/* A formula too long for the column becomes a run of terms, with line breaks between them. */
:root math[${FIT_ATTR}="break"] {
  display: inline !important; white-space: normal !important; text-align: center !important;
}
:root math[${FIT_ATTR}="break"][display="block"] { display: block !important; }
:root math[${FIT_ATTR}="break"] :is(${MATH_ROWS}) { display: inline !important; }
:root math[${FIT_ATTR}="break"] :is(${MATH_TERMS}) { display: inline math !important; }
:root math[${FIT_ATTR}="break"] mo:is(${MATH_TERMS}) { margin: 0 0.22em !important; }
/* An image alone in its block sits on the text baseline, so the line box is taller than the image:
   a full-height image then spills an empty line onto the next page. */
:root [${SOLO_ATTR}] { vertical-align: bottom !important; }
`;
}
