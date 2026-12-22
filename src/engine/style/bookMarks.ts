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
 *                  "plate" (dark colours on transparent)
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
/** A paragraph this long is running text, not a heading or a line of display type. */
const RUNNING_TEXT = 120;
/** A size with this much of the section is body text, not one enlarged opening paragraph. */
const RUNNING_SHARE = 0.2;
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
    if (!isStyled(el)) continue;
    for (const p of OWNED)
      if (el.style.getPropertyPriority(p)) el.style.setProperty(p, el.style.getPropertyValue(p));
  }
}

/** Elements of an unknown namespace (epub:switch) have no style of their own. */
const isStyled = (el: Element): boolean => 'style' in el;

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

export interface BlockText {
  size: number;
  chars: number;
  /** Part of a quotation, list, table or note: set apart from the prose around it. */
  apart: boolean;
}

const APART = 'blockquote, li, dl, table, figure, aside';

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
    if (!b) blocks.set(block, (b = { size: px(read(block).fontSize), chars: 0, apart: !!block.closest(APART) }));
    b.chars += text.length;
    if (parent !== block && text.length <= 12) markInline(block, parent, b.size, first && text.length <= 4, read, writes);
  }
  const sized = [...blocks].filter(([el, b]) => b.size > 0 && isStyled(el) && el.matches(SIZED_BLOCKS));
  const base = bodySize(sized.map(([, b]) => b), px(read(body).fontSize));
  if (!base) return;
  for (const [el, b] of sized) {
    const same = b.size >= base.min && b.size <= base.max;
    const ratio = same ? 1 : Math.min(MAX_RATIO, Math.max(MIN_RATIO, b.size / (b.size < base.min ? base.min : base.max)));
    if (Math.abs(ratio - 1) <= SAME_SIZE) continue;
    writes.push(() => {
      el.setAttribute(MARK.size, '');
      (el as HTMLElement).style.setProperty('--er-size', String(Math.round(ratio * 1000) / 1000));
    });
  }
}

/**
 * The size of the section's body text: the one most of its prose has. Many books set every paragraph
 * to 0.8em or 12px, and that must come out at the reader's size. Prose must not grow because a
 * section consists mostly of small quotations or verse, so larger sizes that hold ordinary running
 * text belong to the body text too (`max`). A nearly empty section is measured against the largest
 * size that is not larger than the document's own.
 */
export function bodySize(blocks: readonly BlockText[], documentSize: number): { min: number; max: number } | null {
  const [chars, total] = bySize(blocks);
  const [prose] = bySize(blocks.filter((b) => !b.apart));
  const common = [prose, chars].map(mostUsed).find((c) => c && c[1] >= ENOUGH_TEXT);
  if (common) {
    const running = blocks.filter(
      (b) =>
        b.size > common[0] && b.chars >= RUNNING_TEXT &&
        (Math.abs(b.size / documentSize - 1) <= SAME_SIZE || chars.get(b.size)! >= total * RUNNING_SHARE),
    );
    return { min: common[0], max: Math.max(common[0], ...running.map((b) => b.size)) };
  }
  const largest = mostUsed(chars);
  if (!largest) return null;
  const modest = [...chars.keys()].filter((size) => size <= documentSize * (1 + SAME_SIZE));
  const size = modest.length ? Math.max(...modest) : largest[0];
  return { min: size, max: size };
}

function bySize(blocks: readonly BlockText[]): [chars: Map<number, number>, total: number] {
  const chars = new Map<number, number>();
  let total = 0;
  for (const b of blocks) {
    chars.set(b.size, (chars.get(b.size) ?? 0) + b.chars);
    total += b.chars;
  }
  return [chars, total];
}

const mostUsed = (chars: Map<number, number>) => [...chars].sort((a, b) => b[1] - a[1])[0];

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

/**
 * An inline drawing in black only follows the text colour. One that mixes dark paint with other
 * colours gets a light plate; one without any dark paint is readable on a dark page as it is.
 */
function markDrawings(doc: Document, read: StyleOf, writes: Array<() => void>): void {
  for (const svg of doc.body.querySelectorAll('svg')) {
    if (svg.parentElement?.closest('svg') || svg.querySelector('image, foreignObject')) continue;
    const shapes = svg.querySelectorAll(SHAPES);
    if (!shapes.length) continue;
    const inks: Array<() => void> = [];
    let black = shapes.length <= MAX_SVG_SHAPES;
    let dark = false;
    for (const el of [...shapes].slice(0, MAX_SVG_SHAPES)) {
      if (el.closest('clipPath, mask')) continue;
      const s = read(el);
      for (const [css, mark] of [[s.fill, MARK.fill], [s.stroke, MARK.stroke]] as const) {
        if (!css || css === 'none' || (mark === MARK.fill && el.localName === 'line')) continue;
        const paint = paintOf(css);
        if (paint === 'clear') continue;
        if (paint === 'ink') inks.push(() => el.setAttribute(mark, ''));
        else black = false;
        if (DARK.has(paint)) dark = true;
      }
    }
    if (black) writes.push(...inks);
    else if (dark || [...svg.querySelectorAll('stop')].some((el) => DARK.has(paintOf(read(el).stopColor))))
      writes.push(() => svg.setAttribute(MARK.art, 'plate'));
  }
}

type Paint = 'ink' | 'dark' | 'light' | 'clear';
const DARK = new Set<Paint>(['ink', 'dark']);

/**
 * "ink": solid black. "clear": paints nothing (`transparent` is black with no opacity). Shades of
 * black are only "dark": the text colour would cover what shows through them. A gradient or pattern
 * counts as light here, its stops are looked at separately.
 */
function paintOf(css: string): Paint {
  const c = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?/.exec(css);
  if (!c) return 'light';
  const [r, g, b, alpha] = [+c[1]!, +c[2]!, +c[3]!, c[4] === undefined ? 1 : +c[4]];
  if (alpha === 0) return 'clear';
  if (alpha >= 0.95 && Math.max(r, g, b) <= 64) return 'ink';
  return isDark(r, g, b) ? 'dark' : 'light';
}

/** Too dark to read on a dark page: black, and saturated colours such as deep blue or dark red. */
export const isDark = (r: number, g: number, b: number): boolean => 0.2126 * r + 0.7152 * g + 0.0722 * b < 80;

const px = (v: string): number => Number.parseFloat(v) || 0;
