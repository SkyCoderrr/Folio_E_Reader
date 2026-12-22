// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Toaster } from './Toaster';

let root: Root | null = null;
beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true));
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  toast.dismiss();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

it('replaces every neutral colour of Sonner with a token, those under the pointer too', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root!.render(<Toaster />));
  await act(async () => void toast('Added 1 book', { closeButton: true, duration: Infinity }));
  // Sonner shows a toast from a timer.
  const { style, dataset } = await vi.waitFor(async () => {
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    const list = document.querySelector<HTMLElement>('[data-sonner-toaster]');
    if (!list) throw new Error('no toast yet');
    return list;
  });

  const sonner = readFileSync('node_modules/sonner/dist/styles.css', 'utf8');
  const names = new Set(
    [...sonner.matchAll(/\[data-sonner-toaster\]\[data-sonner-theme='([^']+)'\]\s*\{([^}]*)\}/g)]
      .filter(([, theme]) => theme === dataset.sonnerTheme)
      .flatMap(([, , body]) => [...body!.matchAll(/(--normal-[\w-]+)\s*:/g)].map((m) => m[1]!)),
  );
  // An update of Sonner that renames them must not leave this test with nothing to look at.
  expect([...names]).toEqual(expect.arrayContaining(['--normal-bg', '--normal-bg-hover', '--normal-border-hover', '--normal-text']));
  for (const name of names) expect(style.getPropertyValue(name), name).toMatch(/^var\(--[\w-]+\)$/);
  // The close button lies half on the page: a tint as its fill would let the text through.
  for (const name of ['--normal-bg', '--normal-bg-hover'])
    expect(style.getPropertyValue(name), name).toMatch(/^var\(--surface-/);
});
