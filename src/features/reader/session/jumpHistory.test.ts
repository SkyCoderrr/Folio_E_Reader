import { describe, expect, it } from 'vitest';
import type { Locator } from '@contract/types';
import { JumpHistory } from './jumpHistory';

/** One screen = 1% of the book. */
const at = (percent: number): Locator => ({
  sectionIndex: 0, cfi: null, charOffset: percent * 1000, globalCharOffset: null, progress: percent / 100, snippet: '',
});
const history = (restored?: ConstructorParameters<typeof JumpHistory>[1]) =>
  new JumpHistory((a, b) => Math.abs(a.progress - b.progress) * 100, restored);
const jump = (h: JumpHistory, from: number, to: number) => {
  h.begin(at(from));
  h.relocated(at(to), true, at(from));
};

describe('JumpHistory', () => {
  it('offers the way back after a jump, and forward after going back', () => {
    const h = history();
    expect(h.view()).toEqual({ back: null, forward: null, offer: false });
    jump(h, 12, 68);
    expect(h.view()).toEqual({ back: 0.12, forward: null, offer: true });
    expect(h.step('back', at(68))).toEqual(at(12));
    h.relocated(at(12), true, at(68));
    expect(h.view()).toEqual({ back: null, forward: 0.68, offer: false });
    expect(h.step('forward', at(12))).toEqual(at(68));
    h.relocated(at(68), true, at(12));
    expect(h.view()).toEqual({ back: 0.12, forward: null, offer: false });
    expect(h.step('forward', at(68))).toBeNull();
  });

  it('keeps the page the reader left while they hop around without reading', () => {
    const h = history();
    jump(h, 12, 68);
    jump(h, 68, 40);
    jump(h, 40, 90);
    expect(h.view().back).toBe(0.12);
    h.step('back', at(90));
    expect(h.view().back).toBeNull();
  });

  it('remembers a place that was read at before jumping on', () => {
    const h = history();
    jump(h, 12, 68);
    h.relocated(at(69.5), false, at(68));
    jump(h, 69.5, 90);
    expect(h.step('back', at(90))).toEqual(at(69.5));
    h.relocated(at(69.5), true, at(90));
    expect(h.step('back', at(69.5))).toEqual(at(12));
  });

  it('puts the pill away once the reader reads on, but keeps the place', () => {
    const h = history();
    jump(h, 12, 68);
    h.relocated(at(69), false, at(68));
    expect(h.view().offer).toBe(true);
    h.relocated(at(70.5), false, at(69));
    expect(h.view()).toMatchObject({ offer: false, back: 0.12 });
  });

  it('takes an arrival nobody announced for a link inside the book', () => {
    const h = history();
    h.relocated(at(97), true, at(30));
    expect(h.view()).toEqual({ back: 0.3, forward: null, offer: true });
    h.relocated(at(30), true, at(97)); // the note's own return link
    expect(h.view()).toEqual({ back: null, forward: null, offer: false });
  });

  it('counts a glide to a chapter end as a jump, and ignores moves within the screen', () => {
    const h = history();
    h.begin(at(12));
    h.relocated(at(12.1), false, at(12)); // the settle of earlier scrolling
    expect(h.view().offer).toBe(false);
    h.relocated(at(14), false, at(12.1));
    expect(h.view()).toMatchObject({ back: 0.12, offer: true });
    const near = history();
    jump(near, 12, 12.4);
    expect(near.view()).toEqual({ back: null, forward: null, offer: false });
  });

  it('forgets an announced jump that went nowhere as soon as the reader moves', () => {
    const h = history();
    h.begin(at(100)); // Ctrl+End at the end
    h.cancel();
    h.relocated(at(98), false, at(100));
    expect(h.view().back).toBeNull();
  });

  it('leaves from the first place when a second jump starts before the first arrives', () => {
    const h = history();
    h.begin(at(12));
    h.begin(at(12.2));
    h.relocated(at(50), true, at(12));
    expect(h.view().back).toBe(0.12);
  });

  it('survives closing the book and a new progress basis', () => {
    const h = history();
    jump(h, 12, 68);
    const again = history(h.snapshot());
    expect(again.view()).toEqual({ back: 0.12, forward: null, offer: true });
    again.rescale((l) => l.progress / 2);
    expect(again.view().back).toBe(0.06);
  });
});
