import defaults from '../../../contract/settings.defaults.json';
import type { EpubStyleOverride, ReadingStyle } from './readingStyle';
import { faded, farthest, mix, parseHex, readable, toHex } from './color';
import { MARK, PARAGRAPHS, SIZED_BLOCKS } from './bookMarks';
import type { CompiledStyle } from './types';

export interface CompileStyleOptions {
  format?: 'epub' | 'txt';
  styleOverride?: EpubStyleOverride;
  /** Overrides for deterministic tests; otherwise use the host's CSS.supports. */
  features?: { punctuationTrim?: boolean; autospace?: boolean; hangingPunctuation?: boolean };
}

const supports = (property: string, value: string) =>
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports(property, value);

// A family is always a CSS string, never a selector or a declaration fragment.
const family = (value: string) =>
  `"${value.replace(/["\\\n\r\f]/g, (char) => `\\${char.codePointAt(0)!.toString(16)} `)}"`;

/**
 * Ids nothing has: a selector with these beats every selector a book uses with `!important`,
 * including ones with an id of their own.
 */
const WIN = ':not(#er-x#er-x)';

/** sRGB brightness 0..1 of a #RRGGBB colour. */
const brightness = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

/** font-family of the reading text: Latin first, then Chinese, then the generic fallback. */
export const fontStack = (font: ReadingStyle['font']): string =>
  `${family(font.latin)}, ${family(font.cjk)}, ${font.fallback}`;

/** Input is the validated effective ReadingStyle from settings (contract/settings.md). */
export function compileStyle(
  style: ReadingStyle,
  options: CompileStyleOptions = {},
): CompiledStyle {
  const { colors, font, text, layout, cjk } = style;
  const level = options.styleOverride ?? defaults.epub.styleOverride;
  const strong = level !== 'minimal' || options.format === 'txt';
  const important = strong ? ' !important' : '';
  const fonts = fontStack(font);
  const paragraphs = PARAGRAPHS;
  // Paragraphs the book centres or sets right keep that, except when its style is dropped entirely.
  const own = PARAGRAPHS.split(', ').map((p) => (level === 'full' ? p : `${p}:not([${MARK.align}])`)).join(', ');
  const rules = [
    // Revert descendant declarations to UA semantics (headings, em/strong, lists,
    // tables). Exclude roots and media: their sizing belongs to the renderer.
    ...(level === 'full'
      ? [
          'body :where(:not(img, svg, svg *, video, canvas, object, embed)) { all: revert !important; }',
        ]
      : []),
    `html, body {\n  background-color: ${colors.background} !important;\n  color: ${colors.text} !important;\n${strong ? `  font-family: ${fonts}${important};\n  font-size: ${font.size}px${important};\n  font-weight: ${font.weight}${important};\n  line-height: ${text.lineHeight}${important};\n  letter-spacing: ${text.letterSpacing}em${important};\n` : ''}}`,
    // Balanced keeps relative heading sizes, italic/bold emphasis and media structure.
    ...(strong
      ? [
          `body :where(p, div, span, li, dt, dd, blockquote, td, th, h1, h2, h3, h4, h5, h6) {\n  font-family: ${fonts} !important;\n  color: ${colors.text} !important;\n  background-color: transparent !important;\n  line-height: ${text.lineHeight} !important;\n  letter-spacing: ${text.letterSpacing}em !important;\n}`,
          `body :where(${SIZED_BLOCKS}) { font-size: ${font.size}px !important; }`,
          ...(level === 'full'
            ? []
            : [`body :where([${MARK.size}]) { font-size: max(9px, calc(${font.size}px * var(--er-size, 1))) !important; }`]),
          // Small raised text, and a drop cap, must not push the lines of a paragraph apart.
          `body :where(sup, sub, [${MARK.raised}], :is(sup, sub, [${MARK.raised}]) *) { line-height: 0 !important; }`,
          `body :where([${MARK.cap}], [${MARK.cap}] *) { line-height: 1 !important; }`,
        ]
      : []),
    ...(strong
      ? [
          `${paragraphs} {\n  margin-block-start: 0${important};\n  margin-block-end: ${text.paragraphSpacing}em${important};\n}`,
          ...(text.align !== 'publisher' ? [`${own} { text-align: ${text.align}${important}; }`] : []),
        ]
      : []),
    ...(text.align === 'justify' ? [`body { hyphens: auto${important}; }`] : []),
    // Colours win in all levels, including text inside links or coloured spans.
    `html, body { background-image: none !important; }`,
    `body *${WIN}, body *${WIN}::before, body *${WIN}::after { color: ${colors.text} !important; background-color: transparent !important; text-shadow: none !important; }`,
    `body a:any-link${WIN}, body a:any-link *${WIN} { color: ${colors.accent} !important; }`,
    // Rules and frames were drawn for white paper: keep them, in a quiet shade of the text colour.
    `body *:not(svg *)${WIN} { border-color: color-mix(in srgb, currentColor 40%, transparent) !important; }`,
    `body [${MARK.fill}]${WIN} { fill: currentColor !important; }`,
    `body [${MARK.stroke}]${WIN} { stroke: currentColor !important; }`,
    ...(brightness(colors.background) < 0.4 ? darkPageArt(colors.text) : []),
    `::selection { ${selectedText(colors)} }`,
    // A picture is seen through it.
    `:is(img, svg, video, canvas, object, embed)::selection { background-color: ${colors.selection} !important; }`,
    // All descendants, including publisher wrappers and pseudo-elements, stay single column.
    `html, body, body *, body *::before, body *::after {\n  columns: auto !important;\n  column-count: 1 !important;\n  column-width: auto !important;\n  column-span: none !important;\n}`,
    `body :where(:lang(zh), :lang(ja), :lang(ko)), body:where(:lang(zh), :lang(ja), :lang(ko)) {\n  line-break: strict${important};\n  word-break: normal${important};\n  overflow-wrap: anywhere${important};\n  text-justify: inter-character${important};\n}`,
  ];
  const indent =
    text.indentMode === 'publisher' && options.format === 'txt' ? 'force' : text.indentMode;
  if (strong && indent !== 'publisher') {
    rules.push(
      `${paragraphs} { text-indent: ${indent === 'none' ? 0 : text.indentSize}em !important; }`,
      // An indent would push a centred line off its centre.
      ...(level === 'full' ? [] : [`:is(${paragraphs})[${MARK.align}] { text-indent: 0 !important; }`]),
    );
    // TXT source normalization (FMT-06/M4.3) owns stripping leading full-width
    // spaces. CSS alone cannot remove U+3000 without changing text offsets.
  }
  if (options.features?.punctuationTrim ?? supports('text-spacing-trim', 'trim-start'))
    rules.push(
      `body :where(:lang(zh), :lang(ja), :lang(ko)), body:where(:lang(zh), :lang(ja), :lang(ko)) { text-spacing-trim: ${cjk.punctuationTrim ? 'trim-start' : 'space-all'}${important}; }`,
    );
  // FMT-09.5: with letter-spacing on, a line-final full-width mark must not carry trailing space.
  // Chromium has no per-glyph control, so hang the mark where hanging-punctuation exists (the
  // spacing then falls outside the line box); engines without it keep text-spacing-trim only.
  if (
    strong &&
    text.letterSpacing > 0 &&
    (options.features?.hangingPunctuation ?? supports('hanging-punctuation', 'allow-end'))
  )
    rules.push(
      `body :where(:lang(zh), :lang(ja), :lang(ko)), body:where(:lang(zh), :lang(ja), :lang(ko)) { hanging-punctuation: allow-end${important}; }`,
    );
  if (options.features?.autospace ?? supports('text-autospace', 'normal'))
    rules.push(
      `body :where(:lang(zh), :lang(ja), :lang(ko)), body:where(:lang(zh), :lang(ja), :lang(ko)) { text-autospace: ${cjk.autospace ? 'normal' : 'no-autospace'}${important}; }`,
    );
  return {
    css: rules.join('\n\n') + '\n',
    fontSizePx: font.size,
    lineHeightPx: font.size * text.lineHeight,
    maxLineWidthPx: layout.maxLineWidthEm === 0 ? null : layout.maxLineWidthEm * font.size,
    marginXPx: layout.marginX,
    marginYPx: layout.marginY,
    pageGapPx: layout.pageGap,
    background: colors.background,
    foreground: colors.text,
    notice: noticeColors(colors.background, colors.text),
  };
}

/**
 * The tint (#RRGGBBAA) as it looks on the page, without what else is behind it: selected text can lie
 * in a highlight. The text is its own colour, or as far from it as reading on the tint takes. Just short of opaque, because Chromium lightens a selection that is.
 */
function selectedText(colors: ReadingStyle['colors']): string {
  const tint = colors.selection;
  const alpha = tint.length === 9 ? Number.parseInt(tint.slice(7), 16) / 255 : 1;
  const under = mix(parseHex(colors.background)!, parseHex(tint)!, alpha);
  const ink = toHex(readable(parseHex(colors.text)!, [under], 4.5, farthest(under)));
  return `background-color: ${toHex(under)}fe !important; color: ${ink} !important;`;
}

/** The reading colours with enough contrast for a message (4.5:1) or an icon (3:1). */
function noticeColors(background: string, text: string): CompiledStyle['notice'] {
  const page = parseHex(background)!;
  const ink = readable(parseHex(text)!, [page], 4.5, farthest(page));
  return {
    text: toHex(ink),
    quiet: toHex(faded(ink, page, 0.25, 4.5)),
    mark: toHex(faded(ink, page, 0.55, 3)),
  };
}

/** Transparent pictures on a dark page (bookArt.ts, bookMarks.ts): see MARK.art. */
function darkPageArt(text: string): string[] {
  return [
    `body [${MARK.art}="ink"]${WIN} { filter: invert(${brightness(text).toFixed(2)}); }`,
    `body [${MARK.art}="plate"]${WIN} { background-color: color-mix(in srgb, ${text} 80%, white) !important; border-radius: 2px; }`,
  ];
}
