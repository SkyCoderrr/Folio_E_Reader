import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { contrast, luminance, parseHex } from '../../engine/style/color';
import { BUILTIN_PRESETS } from '../../engine/style/readingStyle';
import { themeTokens } from '../../ui/themeTokens';

const css = readFileSync(new URL('../../ui/tokens.css', import.meta.url), 'utf8');
const tok = (n: string) => parseHex(new RegExp(`--${n}:\\s*(#[0-9a-fA-F]{6})`).exec(css)![1]!)!;
const toc = readFileSync(new URL('./toc.module.css', import.meta.url), 'utf8');

it('read chapters are ~half the unread luminance yet readable on the sidebar (t28u)', () => {
  const read = tok('toc-read');
  const ratio = luminance(read) / luminance(tok('text-1'));
  expect(ratio).toBeGreaterThanOrEqual(0.45);
  expect(ratio).toBeLessThanOrEqual(0.55);
  for (const bg of ['surface-1', 'surface-2']) expect(contrast(read, tok(bg))).toBeGreaterThanOrEqual(4.5);
});

it('read and unread chapters differ clearly in every built-in theme', () => {
  for (const { name, style } of BUILTIN_PRESETS) {
    const t = themeTokens(style.colors.background, style.colors.text, style.colors.accent)!;
    const on = (k: `--${string}`) => contrast(parseHex(t[k]!)!, parseHex(t['--surface-1']!)!);
    expect(on('--text-1') / on('--toc-read'), name).toBeGreaterThan(1.6);
  }
});

it('sidebar rows use text-1 (unread) and toc-read (read)', () => {
  expect(toc).toMatch(/\.item \{[^}]*color: var\(--text-1\)/);
  expect(toc).toMatch(/\.item\[data-read='true'\] \{\s*color: var\(--toc-read\)/);
});
