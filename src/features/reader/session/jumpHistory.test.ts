import { describe, expect, it } from 'vitest';
import type { Locator } from '@contract/types';
import { JumpHistory, READ_MS, type JumpSnapshot } from './jumpHistory';

/** Places are given in characters; the book has 100 000. */
const at = (chars: number): Locator => ({
  sectionIndex: 0, cfi: null, charOffset: chars, globalCharOffset: chars, progress: chars / 100_000, snippet: '',
});

/** A reader looking at a page of `perPage` characters, `pages` of them side by side. */
function reader(perPage: number, pages = 1, start = 0, restored?: JumpSnapshot) {
  let here = start;
  const pagesAway = (l: Locator) => Math.abs(l.charOffset - here) / perPage;
  const history = new JumpHistory({ pagesAway, inSight: (l) => pagesAway(l) < pages }, restored);
  const go = (to: number, match = false) => {
    const from = history.leave(at(here), match);
    here = to;
    history.arrived(from, at(to));
  };
  return {
    history,
    get here() {
      return here;
    },
    jump: (to: number) => go(to),
    match: (to: number) => go(to, true),
    move(chars: number) {
      here += chars;
      history.readOn();
    },
    turn(n = 1) {
      for (let i = 0; i < Math.abs(n); i++) this.move(Math.sign(n) * perPage);
    },
    step(direction: 'back' | 'forward', count = 1) {
      const to = history.entry(direction, count);
      if (!to) return null;
      const from = at(here);
      here = to.at.charOffset;
      history.stepped(direction, from, to.count);
      return here;
    },
  };
}

// Characters per page turn, measured in the running app at 1280 and 1600 px.
describe.each([
  ['a TXT in Chinese, one page', 290, 1],
  ['a TXT in Chinese, two pages', 320, 2],
  ['Alice, two pages, sparse', 1000, 2],
  ['Alice, two pages, dense', 1450, 2],
])('%s (%i characters a turn)', (_name, perPage, pages) => {
  it('one page read is a place to come back to', () => {
    const r = reader(perPage, pages);
    r.jump(20_000);
    r.turn();
    const reading = r.here;
    r.jump(60_000);
    expect(r.step('back')).toBe(reading);
    expect(r.step('back')).toBe(0);
  });
  it('the pill goes after two page turns, and the place stays', () => {
    const r = reader(perPage, pages, 5000);
    r.jump(20_000);
    r.turn();
    expect(r.history.view().offer).toBe(true);
    r.turn();
    expect(r.history.view()).toMatchObject({ offer: false, back: 0.05 });
  });
  it('Home two page turns into a chapter keeps the way back', () => {
    const r = reader(perPage, pages, 20_000);
    r.turn(2);
    const reading = r.here;
    r.jump(20_000);
    expect(r.step('back')).toBe(reading);
  });
});

describe('JumpHistory', () => {
  it('offers the way back after a jump, and forward after going back', () => {
    const r = reader(1000, 1, 12_000);
    expect(r.history.view()).toEqual({ back: null, forward: null, offer: false });
    r.jump(68_000);
    expect(r.history.view()).toEqual({ back: 0.12, forward: null, offer: true });
    expect(r.step('back')).toBe(12_000);
    expect(r.history.view()).toEqual({ back: null, forward: 0.68, offer: false });
    expect(r.step('forward')).toBe(68_000);
    expect(r.history.view()).toEqual({ back: 0.12, forward: null, offer: false });
    expect(r.step('forward')).toBeNull();
  });

  it('keeps the page the reader left while they hop around without reading', () => {
    const r = reader(1000, 1, 12_000);
    for (const to of [68_000, 40_000, 90_000]) r.jump(to);
    r.move(200); // a nudge, not a page
    r.jump(30_000);
    expect(r.step('back')).toBe(12_000);
    expect(r.history.view().back).toBeNull();
  });

  it('staying on the page it landed on is reading there too, and leaves the pill as it is', () => {
    const r = reader(1000, 2, 12_000);
    r.jump(40_000);
    r.history.stayed(READ_MS);
    expect(r.history.view()).toEqual({ back: 0.12, forward: null, offer: true });
    r.jump(80_000);
    expect(r.step('back')).toBe(40_000);
    expect(r.step('back')).toBe(12_000);
  });

  it('the time of one stop is not counted for the next', () => {
    const r = reader(1000, 1, 12_000);
    for (const to of [30_000, 50_000, 70_000]) {
      r.jump(to);
      r.history.stayed(READ_MS * 0.6);
    }
    expect(r.step('back')).toBe(12_000);
    expect(r.history.view().back).toBeNull();
  });

  it('a chapter read from its first page is where a search leads back to; so is a match read at length', () => {
    const r = reader(1000, 1, 12_000);
    r.jump(40_000);
    r.history.stayed(READ_MS);
    r.match(60_000);
    r.match(70_000);
    r.history.stayed(READ_MS);
    r.match(90_000);
    expect(r.step('back')).toBe(70_000);
    expect(r.step('back')).toBe(40_000);
    expect(r.step('back')).toBe(12_000);
    expect(r.history.view().back).toBeNull();
  });

  it('counts a page turned just before the next jump, though it was not reported yet', () => {
    const r = reader(1000, 1, 12_000);
    let here = 68_000;
    r.jump(here);
    here += 1000;
    const h = new JumpHistory(
      { pagesAway: (l) => Math.abs(l.charOffset - here) / 1000, inSight: (l) => l.charOffset === here },
      r.history.snapshot(),
    );
    const from = h.leave(at(here));
    here = 90_000;
    h.arrived(from, at(here));
    expect(h.view().back).toBe(0.69);
  });

  it('a link that leads back to the page it was left from: nothing to undo', () => {
    const r = reader(1000, 1, 30_000);
    r.jump(97_000);
    r.jump(30_400); // the note's own return link, somewhere on that page
    expect(r.history.view()).toEqual({ back: null, forward: null, offer: false });
  });

  it('a jump within the screen is none', () => {
    const r = reader(1000, 1, 12_000);
    r.jump(12_400);
    expect(r.history.view()).toEqual({ back: null, forward: null, offer: false });
  });

  it('a step changes nothing until it is taken, and goes no further than there are places', () => {
    const r = reader(1000, 1, 12_000);
    r.jump(40_000);
    r.turn(3);
    r.jump(80_000);
    const before = r.history.view();
    expect(r.history.entry('back', 2)).toEqual({ at: at(12_000), count: 2 });
    expect(r.history.entry('forward', 1)).toBeNull();
    expect(r.history.view()).toEqual(before);
    expect(r.step('back', 5)).toBe(12_000);
    expect(r.step('forward')).toBe(43_000);
    expect(r.step('forward')).toBe(80_000);
  });

  it('survives closing the book and a new progress basis', () => {
    const r = reader(1000, 1, 12_000);
    r.jump(68_000);
    const again = reader(1000, 1, 68_000, r.history.snapshot()).history;
    expect(again.view()).toEqual({ back: 0.12, forward: null, offer: true });
    again.rescale((l) => l.progress / 2);
    expect(again.view().back).toBe(0.06);
  });

  describe('stepping through search matches is one jump', () => {
    it('far apart', () => {
      const r = reader(1000, 1, 12_000);
      for (const to of [30_000, 31_000, 60_000, 90_000]) r.match(to);
      expect(r.history.view()).toMatchObject({ back: 0.12, offer: true });
      expect(r.step('back')).toBe(12_000);
      expect(r.history.view().back).toBeNull();
    });

    it('less than a page apart, starting on the page itself', () => {
      const r = reader(1000, 1, 12_000);
      for (let to = 12_600; to < 20_000; to += 600) r.match(to);
      r.match(60_000);
      expect(r.step('back')).toBe(12_000);
      expect(r.history.view().back).toBeNull();
    });

    it('with the view moved a little to show each match, after hopping in Contents', () => {
      const r = reader(1000, 1, 12_000);
      r.jump(40_000);
      for (let to = 40_600; to < 50_000; to += 600) {
        r.match(to);
        r.move(-250);
      }
      expect(r.step('back')).toBe(12_000);
      expect(r.history.view().back).toBeNull();
    });

    it('round the book to where it started: nothing to go back to', () => {
      const r = reader(1000, 1, 12_000);
      for (const to of [30_000, 90_000, 12_300]) r.match(to);
      expect(r.history.view()).toMatchObject({ back: null, offer: false });
      r.match(30_000);
      expect(r.history.view()).toMatchObject({ back: 0.12, offer: true });
    });

    it('a page read at a match is a place of its own, and so is one after going back', () => {
      const r = reader(1000, 1, 12_000);
      r.match(30_000);
      r.turn();
      r.match(60_000);
      expect(r.step('back')).toBe(31_000);
      expect(r.step('back')).toBe(12_000);
      r.match(70_000);
      expect(r.step('back')).toBe(12_000);
    });
  });
});
