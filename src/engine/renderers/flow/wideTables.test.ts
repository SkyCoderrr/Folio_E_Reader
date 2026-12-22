// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { WIDE_ATTR } from './frameCss';
import { markWideTables } from './wideTables';

const size = (el: Element, p: Record<string, number>) =>
  Object.entries(p).forEach(([k, value]) => Object.defineProperty(el, k, { value, configurable: true }));

it('marks a table that cannot fit, leaves one that does, and takes the mark back when there is room', () => {
  document.body.innerHTML = '<table id="w"><tr><td><table id="in"></table></td></tr></table><table id="f"></table>';
  const [w, inner, f] = ['w', 'in', 'f'].map((id) => document.getElementById(id)!) as [HTMLElement, HTMLElement, HTMLElement];
  size(document.body, { clientWidth: 720 });
  size(w, { offsetWidth: 2100 });
  size(inner, { offsetWidth: 2000 });
  size(f, { offsetWidth: 720 });
  markWideTables(document);
  expect([w, inner, f].map((t) => t.hasAttribute(WIDE_ATTR))).toEqual([true, false, false]);
  size(w, { offsetWidth: 720, clientWidth: 720, scrollWidth: 2100 }); // now scrolls in its box
  markWideTables(document);
  expect(w.hasAttribute(WIDE_ATTR)).toBe(true);
  size(w, { clientWidth: 2200, scrollWidth: 2200 });
  markWideTables(document);
  expect(w.hasAttribute(WIDE_ATTR)).toBe(false);
});
