/**
 * What the reading style must know about the publisher's own style, read once per section document
 * before the reading style is applied and left on the elements as data attributes (compileStyle has
 * the rules for them). SectionFrame calls `markBookStyle`, so both renderers get it.
 *
 *  data-er-align   a paragraph the book centres or sets to the right; it keeps that alignment
 *  data-er-size    a block whose text is larger or smaller than the section's body text; it keeps
 *                  that ratio (`--er-size`) to the reader's font size
 *  data-er-cap     a drop cap: its own tight line height, so the lines around it stay even
 *  data-er-raised  a note mark raised without <sup>: takes no line height of its own
 *  data-er-fill, data-er-stroke   paint of an all-black drawing, drawn in the text colour instead
 *  data-er-art     a picture that needs help on a dark page: "ink" (black on transparent) or
 *                  "plate" (colours on transparent)
 */
export const MARK = {
  align: 'data-er-align',
  size: 'data-er-size',
  cap: 'data-er-cap',
  raised: 'data-er-raised',
  fill: 'data-er-fill',
  stroke: 'data-er-stroke',
  art: 'data-er-art',
} as const;

/** The blocks the reading style sets to the reader's font size (compileStyle). */
export const SIZED_BLOCKS = 'p, div, li, dt, dd, blockquote, td, th';
/** The paragraphs the reading style aligns, spaces and indents (compileStyle). */
export const PARAGRAPHS = 'p, div.paragraph';

const TEXT_BLOCKS = `${SIZED_BLOCKS}, h1, h2, h3, h4, h5, h6, pre`;
/** Sizes this close to the body text are the body text. */
const SAME_SIZE = 0.04;
const MIN_RATIO = 0.7;
const MAX_RATIO = 3;
/** A section with less body text than this (title page, dedication) says little about the book. */
const ENOUGH_TEXT = 200;
const MAX_SVG_SHAPES = 400;

type StyleOf = (el: Element) => CSSStyleDeclaration;

/** `texts`: the section's text nodes in document order. */
export function markBookStyle(doc: Document, texts: readonly Text[], styleOf?: StyleOf): void {
  const view = doc.defaultView;
  const read = styleOf ?? (view ? (el: Element) => view.getComputedStyle(el) : null);
  if (!read || !doc.body) return;
  dropInlinePriority(doc);
  const writes: Array<() => void> = [];
  markDrawings(doc, read, writes);
  // Nothing to preserve in a document without styles of its own (every TXT chapter).
  if (hasOwnStyle(doc)) {
    markAlignment(doc, read, writes);
    markSizes(texts, read, writes, doc.body);
  }
  // All reads first: writing in between would recalculate the styles once per element.
  for (const write of writes) write();
}

function hasOwnStyle(doc: Document): boolean {
  return doc.styleSheets.length > 0 || !!doc.querySelector('style, link[rel~="stylesheet"], [style], [align], center, font');
}

/** No stylesheet can beat an inline `!important`, so the ones the reading style must win lose it. */
const OWNED = [
  'color', 'background-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'font-family', 'font-size', 'line-height', 'letter-spacing', 'text-align', 'text-indent',
];
function dropInlinePriority(doc: Document): void {
  for (const el of doc.querySelectorAll<HTMLElement>('[style*="important" i]')) {
    for (const p of OWNED)
      if (el.style.getPropertyPriority(p)) el.style.setProperty(p, el.style.getPropertyValue(p));
  }
}

function markAlignment(doc: Document, read: StyleOf, writes: Array<() => void>): void {
  for (const p of doc.body.querySelectorAll(PARAGRAPHS)) {
    const s = read(p);
    const align = s.textAlign.replace('-webkit-', '');
    const side =
      align === 'center' ? 'center'
      : s.direction !== 'rtl' && (align === 'right' || align === 'end') ? 'right'
      : null;
    if (side) writes.push(() => p.setAttribute(MARK.align, side));
  }
}

interface BlockText {
  size: number;
  chars: number;
}

function markSizes(texts: readonly Text[], read: StyleOf, writes: Array<() => void>, body: Element): void {
  const blocks = new Map<Element, BlockText>();
  for (const node of texts) {
    const text = node.data.trim();
    const parent = node.parentElement;
    if (!text || !parent) continue;
    const block = parent.closest(TEXT_BLOCKS);
    if (!block) continue;
    let b = blocks.get(block);
    const first = !b;
    if (!b) blocks.set(block, (b = { size: px(read(block).fontSize), chars: 0 }));
    b.chars += text.length;
    if (parent !== block && text.length <= 12) markInline(block, parent, b.size, first && text.length <= 4, read, writes);
  }
  const sized = [...blocks].filter(([el, b]) => b.size > 0 && el.matches(SIZED_BLOCKS));
  const base = bodySize(sized.map(([, b]) => b), px(read(body).fontSize));
  if (!base) return;
  for (const [el, b] of sized) {
    const ratio = Math.min(MAX_RATIO, Math.max(MIN_RATIO, b.size / base));
    if (Math.abs(ratio - 1) <= SAME_SIZE) continue;
    writes.push(() => {
      el.setAttribute(MARK.size, '');
      (el as HTMLElement).style.setProperty('--er-size', String(Math.round(ratio * 1000) / 1000));
    });
  }
}

/**
 * The size of the section's body text: the one most of its text has. Many books set every paragraph
 * to 0.8em or 12px, and that must come out at the reader's size. A nearly empty section is measured
 * against the largest size that is not larger than the document's own.
 */
export function bodySize(blocks: readonly BlockText[], documentSize: number): number {
  const chars = new Map<number, number>();
  for (const b of blocks) chars.set(b.size, (chars.get(b.size) ?? 0) + b.chars);
  const common = [...chars].sort((a, b) => b[1] - a[1])[0];
  if (!common) return 0;
  if (common[1] >= ENOUGH_TEXT) return common[0];
  const modest = [...chars.keys()].filter((size) => size <= documentSize * (1 + SAME_SIZE));
  return modest.length ? Math.max(...modest) : common[0];
}

/** Short text in an inline element: a drop cap (`opening`: it starts its block) or a note mark. */
function markInline(
  block: Element, from: Element, blockSize: number, opening: boolean, read: StyleOf, writes: Array<() => void>,
): void {
  for (let el: Element | null = from; el && el !== block; el = el.parentElement) {
    const target = el;
    const s = read(el);
    if (opening && px(s.fontSize) > blockSize * 1.25) {
      writes.push(() => target.setAttribute(MARK.cap, ''));
      return;
    }
    if (el.localName === 'sup' || el.localName === 'sub') return; // has its own rule
    if ((s.verticalAlign === 'super' || s.verticalAlign === 'sub') && px(s.fontSize) <= blockSize) {
      writes.push(() => target.setAttribute(MARK.raised, ''));
      return;
    }
  }
}

const SHAPES = 'path, line, polyline, polygon, rect, circle, ellipse, text, tspan';

/** An inline drawing in black only follows the text colour; one with colours gets a light plate. */
function markDrawings(doc: Document, read: StyleOf, writes: Array<() => void>): void {
  for (const svg of doc.body.querySelectorAll('svg')) {
    if (svg.parentElement?.closest('svg') || svg.querySelector('image, foreignObject')) continue;
    const shapes = svg.querySelectorAll(SHAPES);
    if (!shapes.length) continue;
    const inks: Array<() => void> = [];
    let black = shapes.length <= MAX_SVG_SHAPES;
    for (let i = 0; black && i < shapes.length; i++) {
      const el = shapes[i]!;
      if (el.closest('clipPath, mask')) continue;
      const s = read(el);
      for (const [paint, mark] of [[s.fill, MARK.fill], [s.stroke, MARK.stroke]] as const) {
        if (!paint || paint === 'none' || (mark === MARK.fill && el.localName === 'line')) continue;
        if (isInk(paint)) inks.push(() => el.setAttribute(mark, ''));
        else black = false;
      }
    }
    if (!black) writes.push(() => svg.setAttribute(MARK.art, 'plate'));
    else writes.push(...inks);
  }
}

function isInk(paint: string): boolean {
  const c = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(paint);
  return !!c && Math.max(+c[1]!, +c[2]!, +c[3]!) <= 64;
}

const px = (v: string): number => Number.parseFloat(v) || 0;
