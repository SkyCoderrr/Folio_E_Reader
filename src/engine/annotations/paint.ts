/**
 * Paints highlights in a section document with the CSS Custom Highlight API, under names of its own
 * and below the marks of a search (engine/search/highlight.ts). No element is inserted, so offsets,
 * layout and the selection stay as they are.
 */
import { ANNOTATION_COLORS, type AnnotationColor } from '@contract/types';
import type { SectionText } from '../renderers/flow/sectionText';
import { spanRange } from '../search/highlight';
import type { NoteMarks } from './colors';

/** A highlight in the text of a section. */
export interface NoteSpan {
  id: string;
  startChar: number;
  endChar: number;
  color: AnnotationColor;
  /** It has a note: a line under it says so. */
  noted: boolean;
}

const STYLE_ID = 'er-notes';
/** On the root while the pointer is on a highlight: a click there does something. */
export const POINTED = 'data-er-on-note';
const fillName = (color: AnnotationColor) => `folio-note-${color}`;
const lineName = (color: AnnotationColor) => `folio-noted-${color}`;
/** The marks of a search have 0 and 1. */
const BELOW_SEARCH = -1;

interface HighlightWindow {
  Highlight?: new (...ranges: Range[]) => { priority: number };
  CSS?: { highlights?: Map<string, unknown> };
}

/** Of several highlights on the same text the shortest is on top, else the newest: `a` before `b`. */
export function onTop(a: NoteSpan, b: NoteSpan): number {
  return a.endChar - a.startChar - (b.endChar - b.startChar) || Number(b.id) - Number(a.id);
}

/** The highlight one sees at each place, as pieces that do not overlap. */
export function visiblePieces(spans: readonly NoteSpan[]): NoteSpan[] {
  const edges = [...new Set(spans.flatMap((s) => [s.startChar, s.endChar]))].sort((a, b) => a - b);
  const pieces: NoteSpan[] = [];
  const layers = [...spans].sort(onTop);
  edges.slice(0, -1).forEach((startChar, i) => {
    const endChar = edges[i + 1]!;
    const top = layers.find((s) => s.startChar <= startChar && s.endChar >= endChar);
    const last = pieces.at(-1);
    if (!top) return;
    if (last?.id === top.id && last.endChar === startChar) last.endChar = endChar;
    else pieces.push({ ...top, startChar, endChar });
  });
  return pieces;
}

/** Replaces what was painted. Returns false where the browser cannot do it. */
export function paintNotes(doc: Document, text: SectionText, spans: readonly NoteSpan[], marks: NoteMarks): boolean {
  clearNotes(doc);
  const win = doc.defaultView as unknown as HighlightWindow | null;
  const registry = win?.CSS?.highlights;
  if (!win?.Highlight || !registry) return false;
  if (!spans.length) return true;
  const pieces = visiblePieces(spans);
  const rules = [`:root[${POINTED}], :root[${POINTED}] * { cursor: pointer !important; }`];
  const put = (name: string, some: readonly NoteSpan[], css: string) => {
    const ranges = some
      .map((s) => spanRange(doc, text, { charOffset: s.startChar, length: s.endChar - s.startChar }))
      .filter((r) => r !== null);
    if (!ranges.length) return;
    const highlight = new win.Highlight!(...ranges);
    highlight.priority = BELOW_SEARCH;
    registry.set(name, highlight);
    rules.push(`::highlight(${name}) { ${css} }`);
  };
  for (const color of ANNOTATION_COLORS) {
    const own = pieces.filter((s) => s.color === color);
    // Links too are written in the colour of the text here: it is the one the tint was made for.
    put(fillName(color), own, `background-color: ${marks[color].fill}; color: ${marks[color].ink};`);
    put(lineName(color), own.filter((s) => s.noted), `text-decoration: underline 2px ${marks[color].line};`);
  }
  const style = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
  style.id = STYLE_ID;
  style.textContent = rules.join('\n');
  // First in <head>: the renderers keep their own style elements last.
  (doc.head ?? doc.documentElement).prepend(style);
  return true;
}

export function clearNotes(doc: Document): void {
  const registry = (doc.defaultView as unknown as HighlightWindow | null)?.CSS?.highlights;
  for (const color of ANNOTATION_COLORS) {
    registry?.delete(fillName(color));
    registry?.delete(lineName(color));
  }
  doc.getElementById(STYLE_ID)?.remove();
}
