/**
 * @vitest-environment jsdom
 * Which rule wins where two of them colour the same state: hovered, disabled, not active. The pairs
 * in themeTokens.test.ts only hold if a control really gets the colours it is meant to.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const load = (...files: string[]) =>
  files.map((f) => readFileSync(join(process.cwd(), 'src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');

/** Splits at commas outside brackets. */
function list(s: string): string[] {
  let depth = 0;
  const out = [''];
  for (const c of s) {
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (c === ',' && !depth) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map((v) => v.trim());
}

/** Classes, attributes and pseudo-classes count 100, elements 1; no stylesheet here uses an id. */
function weight(selector: string): number {
  let sum = 0;
  let rest = selector;
  for (let m; (m = /:(where|is|not)\(((?:[^()]|\([^()]*\))*)\)/.exec(rest)); ) {
    if (m[1] !== 'where') sum += Math.max(...list(m[2]!).map(weight));
    rest = rest.slice(0, m.index) + rest.slice(m.index + m[0].length);
  }
  const strong = rest.match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g)?.length ?? 0;
  const plain = rest.replace(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g, '').match(/[a-z][\w-]*/g)?.length ?? 0;
  return sum + strong * 100 + plain;
}

/** The value of `property` for `el`; the attribute data-is lists the states it is in. */
function winner(css: string, el: Element, property: string): string | undefined {
  let best = -1;
  let value: string | undefined;
  for (const [, selectors, body] of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const found = new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`).exec(body!)?.[1];
    if (!found) continue;
    for (const s of list(selectors!.replace(/:global\(([^)]*)\)/g, '$1'))) {
      if (/^@|::/.test(s)) continue;
      const w = weight(s);
      const now = s.replace(/:(hover|active|focus-visible)\b/g, '[data-is~="$1"]');
      if (w >= best && el.matches(now)) [best, value] = [w, found];
    }
  }
  return value;
}

function el(html: string): Element {
  document.body.innerHTML = html;
  return document.querySelector('[data-it]')!;
}

it('Close keeps the icon colour of its red fill in a window that is not active', () => {
  const css = load('ui/CaptionButtons.module.css');
  const button = (attrs: string, kind = 'btn close') =>
    el(`<div class="group" data-inactive><button data-it class="${kind}" ${attrs}></button></div>`);
  for (const attrs of ['data-is="hover"', 'data-hover', 'data-pressed', 'data-is="hover active"'])
    expect(winner(css, button(attrs), 'color'), attrs).toBe('var(--on-caption-close)');
  expect(winner(css, button(''), 'color')).toBe('var(--text-3)');
  expect(winner(css, button('data-is="hover"', 'btn'), 'color')).toBe('var(--text-3)');
});

it('Cancel on the opening screen stands on a surface when hovered, not on the bare page', () => {
  const css = load('features/reader/ReaderStatus.module.css', 'ui/kit.module.css');
  const cancel = el('<div class="center page"><button data-it class="btn ghost" data-is="hover"></button></div>');
  expect(winner(css, cancel, 'background')).toBe('var(--surface-2)');
  expect(winner(css, cancel, 'color')).toBe('var(--text-1)');
});

it('disabled buttons are quiet by their colours, also under the pointer', () => {
  const css = load('ui/kit.module.css');
  for (const off of ['disabled', 'aria-disabled="true"'])
    for (const kind of ['primary', 'danger', 'secondary', 'ghost']) {
      const button = el(`<button data-it class="btn ${kind}" ${off} data-is="hover active"></button>`);
      expect(winner(css, button, 'color'), kind).toBe('var(--text-3)');
      expect(winner(css, button, 'background'), kind).toBe(kind === 'ghost' ? 'transparent' : 'var(--surface-2)');
      expect(winner(css, button, 'transform'), kind).toBeUndefined();
    }
});

it('the tag of a font steps up on a highlighted row', () => {
  const css = load('features/appearance/appearance.module.css');
  const tag = (row: string) => el(`<button class="fontRow" ${row}><span data-it class="cjkTag"></span></button>`);
  expect(winner(css, tag('data-active'), 'color')).toBe('var(--text-1)');
  expect(winner(css, tag('aria-selected="true"'), 'color')).toBe('var(--text-1)');
  expect(winner(css, tag(''), 'color')).toBe('var(--text-2)');
});

it('no text or control in the reader is faded with opacity: that takes it below its contrast', () => {
  const css = load(
    'ui/kit.module.css', 'features/appearance/appearance.module.css', 'features/txt/txt.module.css',
    'features/search/search.module.css', 'features/reader-parts/ImageViewer.module.css',
  );
  expect(css.match(/opacity: 0?\.\d+/g)).toBeNull();
});

it('every field has an outline of 3:1 and the fill of a field, and sliders show where they end', () => {
  const kit = 'ui/kit.module.css';
  for (const [file, cls, tag] of [
    [kit, 'input', 'input'],
    [kit, 'selectTrigger', 'button'],
    ['features/appearance/appearance.module.css', 'fontTrigger', 'button'],
    ['features/appearance/appearance.module.css', 'search', 'input'],
    ['features/txt/txt.module.css', 'regex', 'textarea'],
    ['features/settings/settings.module.css', 'textarea', 'textarea'],
    ['features/reader/GoToPosition.module.css', 'input', 'input'],
    ['features/search/search.module.css', 'field', 'div'],
  ] as const) {
    const field = el(`<${tag} data-it class="${cls}"></${tag}>`);
    expect(winner(load(file), field, 'border'), `${file} ${cls}`).toBe('1px solid var(--quiet-mark)');
    expect(winner(load(file), field, 'background'), `${file} ${cls}`).toBe('var(--surface-0)');
  }
  expect(winner(load(kit), el('<div data-it class="track"></div>'), 'background')).toBe('var(--track)');
});

it('rings of controls that float over the page or a swatch lie inside them', () => {
  for (const [file, html] of [
    ['features/reader/JumpPill.module.css', '<button data-it class="back" data-is="focus-visible">'],
    ['features/reader/JumpPill.module.css', '<button data-it class="dismiss" data-is="focus-visible">'],
    ['features/autoscroll/AutoScrollPill.module.css', '<button data-it class="button" data-is="focus-visible">'],
    ['features/reader-parts/ImageViewer.module.css', '<div class="toolbar"><button data-it data-is="focus-visible">'],
    ['features/appearance/appearance.module.css', '<button data-it class="themeMore" data-is="focus-visible">'],
    ['ui/kit.module.css', '<div data-it class="popup menuPopup" data-is="focus-visible">'],
  ] as const)
    expect(winner(load(file), el(html), 'outline-offset'), html).toBe('calc(var(--focus-ring) * -1)');
});

it('selected text has the colours of the theme', () => {
  expect(load('style.css')).toMatch(/(?:^|\n)::selection \{\s*background: var\(--accent\);\s*color: var\(--accent-ink\);/);
});
