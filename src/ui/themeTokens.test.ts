import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast, luminance, mix, parseHex, type Rgb } from '../engine/style/color';
import { BUILTIN_PRESETS } from '../engine/style/readingStyle';
import { themeTokens, type ThemeTokens } from './themeTokens';

/** WCAG AA, written out here: taken from the code, a lower bar there would lower it here too. */
const TEXT_CONTRAST = 4.5;
const MARK_CONTRAST = 3;

type Name = `--${string}`;

/** A token as red, green, blue and opacity. */
function read(value: string): { rgb: Rgb; a: number } {
  const hex = parseHex(value);
  if (hex) return { rgb: hex, a: 1 };
  const m = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(value);
  if (!m) throw new Error(`Not a colour: ${value}`);
  return { rgb: [+m[1]!, +m[2]!, +m[3]!], a: +m[4]! };
}

/** The colour on screen where tints lie on a surface: 'surface-1 hover-tint' is a hovered menu row. */
function composite(t: ThemeTokens, layers: string): Rgb {
  return layers.split(' ').reduce<Rgb>((below, name) => {
    const { rgb, a } = read(t[`--${name}`]!);
    return mix(below, rgb, a);
  }, [0, 0, 0]);
}

const over = (surfaces: string, ...tints: string[]) =>
  surfaces.split(' ').flatMap((s) => tints.map((t) => (t ? `surface-${s} ${t}-tint` : `surface-${s}`)));
const SURFACES = over('0 1 2 float', '');

/** Every foreground the stylesheets use, and what it lies on there. */
const PAIRS: [fg: string, min: number, on: string[]][] = [
  // Body text: fields, buttons, menus, panels, notices, selected and hovered rows.
  ['text-1', TEXT_CONTRAST, [
    ...over('0 1 2 float', '', 'hover', 'active', 'accent', 'danger'),
    // A picked option under the pointer; a tag in a row under the pointer.
    ...['surface-1', 'surface-float'].flatMap((s) => ['accent-tint active-tint', 'hover-tint accent-tint', 'hover-tint active-tint'].map((t) => `${s} ${t}`)),
    'footer-bg active-tint',
  ]],
  // Labels, hints; the shortcut of a highlighted menu item; authors in a selected or hovered row.
  ['text-2', TEXT_CONTRAST, [...SURFACES, ...over('0 1 float', 'hover', 'active', 'accent')]],
  ['text-3', TEXT_CONTRAST, [...SURFACES, ...over('0 1 float', 'hover')]],
  ['toc-read', TEXT_CONTRAST, [...over('0 1 2', ''), ...over('0 1', 'hover')]],
  // Current chapter, picked option (also highlighted), toast action, "Finish" in the footer.
  ['accent-text', TEXT_CONTRAST, [...over('0 1 2 float', '', 'hover', 'active'), ...over('0 1 float', 'accent')]],
  // Errors; Delete in a menu, highlighted or not.
  ['danger-text', TEXT_CONTRAST, [...SURFACES, ...over('0 1 float', 'hover'), 'surface-1 danger-tint', 'surface-float danger-tint']],
  ['accent-ink', TEXT_CONTRAST, ['accent', 'accent-hover']],
  ['on-danger', TEXT_CONTRAST, ['danger', 'danger-hover']],
  ['on-caption-close', TEXT_CONTRAST, ['caption-close', 'caption-close-pressed']],
  // Focus rings, switches, slider and progress fills, the dot of the current chapter.
  ['accent', MARK_CONTRAST, [...over('0 1 2 float', '', 'hover', 'active'), 'track']],
  ['danger', MARK_CONTRAST, SURFACES],
  // Outlines of fields and of a switch that is off, disabled icons.
  ['quiet-mark', MARK_CONTRAST, over('0 1 float', '')],
  ['caption-close', MARK_CONTRAST, ['surface-0']],
  // The ring of a colour dot, also under the pointer; the bar beside a quotation, also in the current row.
  ...['amber', 'green', 'blue', 'rose'].map((c): [string, number, string[]] =>
    [`note-${c}-line`, MARK_CONTRAST, [...SURFACES, ...over('0 1 float', 'hover', 'active', 'accent')]]),
  ['page-text', TEXT_CONTRAST, ['page-bg']],
  ['page-text-2', TEXT_CONTRAST, ['page-bg']],
  ['page-accent', MARK_CONTRAST, ['page-bg']],
  ['page-accent-text', TEXT_CONTRAST, ['page-bg']],
];

type Theme = [background: string, text: string, accent: string];

function shortfalls(theme: Theme): string[] {
  const t = themeTokens(...theme)!;
  const seen = new Map<string, Rgb>();
  const colour = (layers: string) => {
    if (!seen.has(layers)) seen.set(layers, composite(t, layers));
    return seen.get(layers)!;
  };
  return PAIRS.flatMap(([fg, min, on]) =>
    on.flatMap((layers) => {
      const got = contrast(colour(fg), colour(layers));
      return got >= min ? [] : [`${theme.join(' ')}: ${fg} on ${layers} ${got.toFixed(2)} < ${min}`];
    }),
  );
}

const COLOURS = [
  '#000000', '#ffffff', '#010101', '#fefefe', '#202020', '#404040', '#5e5e5e', '#6f6f6f', '#747474', '#757575',
  '#767676', '#777777', '#787878', '#808080', '#8a8a8a', '#a0a0a0', '#c0c0c0', '#e0e0e0', '#ff0000', '#00ff00',
  '#0000ff', '#ffff00', '#00ffff', '#ff00ff', '#7f0000', '#003300', '#000066', '#fff8dc', '#e5484d', '#c42b1c',
  '#d9a55b', '#ff8c00', '#2f4f4f', '#4169e1', '#8b4513', '#f3ead7',
];
const ACCENTS = ['#777777', '#ffff00', '#0000ff'];

/** Repeatable noise: a failure names its theme and comes back on the next run. */
function noise(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

const builtIn = (id: string) => {
  const { background, text, accent } = BUILTIN_PRESETS.find((p) => p.id === `builtin.${id}`)!.style.colors;
  return themeTokens(background, text, accent)!;
};

describe('every text and mark is readable on everything it lies on', () => {
  it('in the built-in themes', () => {
    for (const { style: { colors } } of BUILTIN_PRESETS)
      expect(shortfalls([colors.background, colors.text, colors.accent])).toEqual([]);
  });
  it('in every combination of extreme, middling and clashing colours', () => {
    const bad = COLOURS.flatMap((b) => COLOURS.flatMap((t) => ACCENTS.flatMap((a) => shortfalls([b, t, a]))));
    expect(bad.slice(0, 20)).toEqual([]);
  });
  it('in thousands of random themes, greys included', () => {
    const next = noise(20261222);
    const byte = () => Math.floor(next() * 256);
    const colour = () => {
      const c = next() < 0.3 ? Array<number>(3).fill(byte()) : [byte(), byte(), byte()];
      return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    };
    const bad = Array.from({ length: 3000 }, () => shortfalls([colour(), colour(), colour()])).flat();
    expect(bad.slice(0, 20)).toEqual([]);
  });
});

describe('the interface looks like its theme', () => {
  it('is light for a light theme and dark for a dark one', () => {
    for (const [id, scheme] of [['dark', 'dark'], ['night', 'dark'], ['sepia', 'light'], ['light', 'light']] as const) {
      const t = builtIn(id);
      expect(t['color-scheme' as Name], id).toBe(scheme);
      const text = luminance(composite(t, 'text-1'));
      const panel = luminance(composite(t, 'surface-1'));
      expect(text < panel, id).toBe(scheme === 'light');
    }
  });
  it('keeps panels close to the page, and leaves good colours alone', () => {
    for (const { name, style: { colors } } of BUILTIN_PRESETS) {
      const t = themeTokens(colors.background, colors.text, colors.accent)!;
      for (const s of SURFACES)
        expect(contrast(composite(t, s), composite(t, 'page-bg')), `${name} ${s}`).toBeLessThan(1.25);
      expect(t['--page-bg']).toBe(colors.background.toLowerCase());
      expect(t['--page-text']).toBe(colors.text.toLowerCase());
      expect(t['--accent']).toBe(colors.accent.toLowerCase());
    }
  });
  it('lifts its menus off a page that is too dark for their shadow, and only then', () => {
    const float = (bg: string, text: string) => {
      const t = themeTokens(bg, text, '#d9a55b')!;
      return { t, ratio: contrast(composite(t, 'surface-float'), composite(t, 'page-bg')) };
    };
    for (const [bg, text] of [['#0d0d0e', '#8c867c'], ['#000000', '#ffffff'], ['#000010', '#cccccc']] as const) {
      const { t, ratio } = float(bg, text);
      expect(ratio, bg).toBeGreaterThanOrEqual(1.12);
      expect(ratio, bg).toBeLessThan(1.2);
      expect(t['--float-border'], bg).toBe(t['--border-strong']);
    }
    for (const id of ['dark', 'sepia', 'light']) expect(builtIn(id)['--surface-float'], id).toBe(builtIn(id)['--surface-1']);
  });
  it('shows the empty part of a slider, and keeps both bars of a light theme on one tone', () => {
    for (const id of ['dark', 'sepia', 'light', 'night']) {
      const t = builtIn(id);
      for (const s of ['surface-0', 'surface-1', 'surface-float', 'footer-bg'])
        expect(contrast(composite(t, 'track'), composite(t, s)), `${id} ${s}`).toBeGreaterThan(1.4);
    }
    for (const id of ['sepia', 'light']) expect(builtIn(id)['--footer-bg'], id).toBe(builtIn(id)['--surface-0']);
  });
  it('is not much brighter than a page of low contrast', () => {
    const glow = (id: string) => {
      const t = builtIn(id);
      const on = (k: string) => contrast(composite(t, k), composite(t, 'page-bg'));
      return on('text-1') / on('page-text');
    };
    expect(glow('night')).toBeLessThan(1.7);
    expect(glow('dark')).toBeLessThan(1.7);
  });
  it('tints the rows of a coloured theme in its own hue, and those of a grey one in white', () => {
    const cast = ([r, , b]: Rgb) => b - r;
    for (const [bg, text] of [['#0a1a3a', '#e8d9a0'], ['#0b2545', '#e0e6f0']] as const) {
      const t = themeTokens(bg, text, '#d9a55b')!;
      expect(cast(composite(t, 'surface-1 active-tint')), bg).toBeGreaterThanOrEqual(cast(composite(t, 'surface-1')));
    }
    expect(builtIn('dark')['--active-tint']).toBe('rgb(255 255 255 / 0.1)');
  });
  it('orders its text from strong to quiet', () => {
    for (const { name, style: { colors } } of BUILTIN_PRESETS) {
      const t = themeTokens(colors.background, colors.text, colors.accent)!;
      const [one, two, three] = ['text-1', 'text-2', 'text-3'].map((k) =>
        contrast(composite(t, k), composite(t, 'surface-1')));
      expect(one! > two! && two! > three!, `${name}: ${one} ${two} ${three}`).toBe(true);
    }
  });
  it('moves a poor colour no further than it must', () => {
    const t = themeTokens('#ffffff', '#ffff00', '#ffff00')!;
    const ratio = contrast(composite(t, 'page-text'), composite(t, 'page-bg'));
    expect(ratio).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    expect(ratio).toBeLessThan(TEXT_CONTRAST * 1.1);
    const [r, g, b] = composite(t, 'page-text');
    expect([r === g, b]).toEqual([true, 0]); // still a yellow
  });
  it('keeps danger red', () => {
    for (const bg of COLOURS)
      for (const k of ['danger', 'danger-text', 'caption-close']) {
        const [r, g, b] = composite(themeTokens(bg, '#888888', '#d9a55b')!, k);
        expect(r > g && r > b, `${k} on ${bg}`).toBe(true);
      }
  });
  it('returns null for colours that are not hex, so tokens.css applies', () => {
    expect(themeTokens('rebeccapurple', '#fff', '#fff')).toBeNull();
  });
});

const SRC = join(process.cwd(), 'src');
const tokensCss = readFileSync(join(SRC, 'ui/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const declared = new Map(
  [...tokensCss.matchAll(/(--[\w-]+|color-scheme):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]),
);

it('tokens.css is the built-in Dark theme, token for token', () => {
  const dark = builtIn('dark');
  for (const [k, v] of Object.entries(dark)) expect(declared.get(k), k).toBe(v);
  // Whatever else in there is a colour would not follow the theme: only the book covers do not.
  const fixed = [...declared].filter(([k, v]) => /#[0-9a-f]{3}|rgb\(/i.test(v) && !(k in dark)).map(([k]) => k);
  expect(fixed.filter((k) => !k.startsWith('--cover-'))).toEqual([]);
});

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
const stylesheets = files(SRC)
  .filter((f) => f.endsWith('.css') && !f.endsWith('tokens.css'))
  .map((f) => [relative(SRC, f).split(sep).join('/'), readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')] as const);

describe('stylesheets', () => {
  it('take every colour from a token', () => {
    const literal = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|:\s*[^;]*\b(?:white|black|gr[ae]y|red|silver)\b(?!-)[^;]*;/i;
    const bad = stylesheets.flatMap(([f, css]) =>
      css.split('\n').filter((l) => literal.test(l) && !/white-space|url\(/.test(l)).map((l) => `${f}: ${l.trim()}`));
    expect(bad).toEqual([]);
  });
  it('write nothing in the quietest text colour on the tint of a selected row', () => {
    // --text-3 is made for plain and hovered surfaces (PAIRS above). In "Go to" the row that leads
    // nowhere is quiet, and selected: it has to step up.
    const css = stylesheets.find(([f]) => f === 'features/reader/goto/goto.module.css')![1];
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector!, body!] as const);
    const of = (part: string) => rules.filter(([selector]) => selector.includes(part)).map(([, body]) => body).join();
    expect(of(`.row[aria-selected='true'][aria-disabled='true']`)).toMatch(/color: var\(--text-2\)/);
    const both = stylesheets.flatMap(([f, sheet]) =>
      [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, , body]) => /background[^;]*--active-tint/.test(body!) && /(?:^|[\s;])color:\s*var\(--text-3\)/.test(body!))
        .map(([, selector]) => `${f}: ${selector!.trim()}`));
    expect(both).toEqual([]);
  });
  it('name only variables that exist', () => {
    const own = new Set(stylesheets.flatMap(([, css]) => [...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!)));
    // Set by a component or by Base UI on the element itself.
    const inline = new Set(
      files(SRC).filter((f) => /\.tsx?$/.test(f)).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/'(--[\w-]+)'/g)].map((m) => m[1]!)),
    );
    const base = /^--(?:transform-origin|available-(?:width|height)|active-tab-(?:left|width)|anchor-width)$/;
    const bad = stylesheets.flatMap(([f, css]) =>
      [...css.matchAll(/var\((--[\w-]+)(,)?/g)]
        .filter(([, k, fallback]) => !fallback && !declared.has(k!) && !own.has(k!) && !inline.has(k!) && !base.test(k!))
        .map(([, k]) => `${f}: ${k}`));
    expect(bad).toEqual([]);
  });
  it('write no text in the accent or danger fill colour, which only reach 3:1', () => {
    const icons = /\.(?:bookmarked|mark|finished > svg|tick|spinner)\s*$/;
    const bad = stylesheets.flatMap(([f, css]) =>
      [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selector, body]) => /(?:^|[\s;])color:\s*var\(--(?:accent|danger)\)/.test(body!) && !icons.test(selector!.trim()))
        .map(([, selector]) => `${f}: ${selector!.trim()}`));
    expect(bad).toEqual([]);
  });
});
