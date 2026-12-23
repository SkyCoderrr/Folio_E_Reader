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
  const arrive = (to: number) => {
    const before = at(here);
    here = to;
    history.arrived(at(to), before);
  };
  return {
    history,
    arrive,
    get here() {
      return here;
    },
    jump(to: number) {
      history.begin(at(here));
      arrive(to);
    },
    match(to: number) {
      history.begin(at(here), true);
      arrive(to);
    },
    move(chars: number) {
      here += chars;
      history.scrolled(at(here));
    },
    turn(n = 1) {
      for (let i = 0; i < Math.abs(n); i++) this.move(Math.sign(n) * perPage);
    },
    step(direction: 'back' | 'forward') {
      const to = history.step(direction, at(here));
      if (to) arrive(to.charOffset);
      return to && to.charOffset;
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
    h.begin(at(here));
    here = 90_000;
    h.arrived(at(here), at(68_000));
    expect(h.view().back).toBe(0.69);
  });

  it('takes an arrival nobody announced for a link inside the book', () => {
    const r = reader(1000, 1, 30_000);
    r.arrive(97_000);
    expect(r.history.view()).toEqual({ back: 0.3, forward: null, offer: true });
    r.arrive(30_400); // the note's own return link, somewhere on the page it was left from
    expect(r.history.view()).toEqual({ back: null, forward: null, offer: false });
  });

  it('counts a glide to a chapter end as a jump, and ignores moves within the screen', () => {
    const r = reader(1000, 1, 12_000);
    r.history.begin(at(r.here));
    r.move(1500); // the rest of earlier scrolling, while the place is loading
    expect(r.history.view().offer).toBe(false);
    r.history.glides(at(r.here));
    r.move(2000);
    expect(r.history.view()).toMatchObject({ back: 0.12, offer: true });
    const near = reader(1000, 1, 12_000);
    near.jump(12_400);
    expect(near.history.view()).toEqual({ back: null, forward: null, offer: false });
  });

  it('forgets an announced jump that went nowhere as soon as the reader moves', () => {
    const r = reader(1000, 1, 100_000);
    r.history.begin(at(r.here)); // Ctrl+End at the end
    r.history.glides(at(r.here));
    r.history.cancel();
    r.turn(-2);
    expect(r.history.view().back).toBeNull();
  });

  it('leaves from the first place when a second jump starts before the first arrives', () => {
    const r = reader(1000, 1, 12_000);
    r.history.begin(at(12_000));
    r.history.begin(at(12_200));
    r.arrive(50_000);
    expect(r.history.view().back).toBe(0.12);
  });

  it('a step that never arrives costs nothing, and the next link still counts', () => {
    const r = reader(1000, 1, 12_000);
    r.jump(68_000);
    const before = r.history.view();
    expect(r.history.step('back', at(r.here))).toEqual(at(12_000));
    expect(r.history.view()).toEqual(before); // nothing has moved yet
    r.history.failed();
    expect(r.history.view()).toEqual(before);
    r.turn(3);
    r.arrive(90_000);
    expect(r.history.view().back).toBe(0.71);
  });

  it('two steps in a row go two places back, even before the first has arrived', () => {
    const r = reader(1000, 1, 12_000);
    r.jump(40_000);
    r.turn(3);
    r.jump(80_000);
    r.history.step('back', at(r.here));
    expect(r.step('back')).toBe(12_000);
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
