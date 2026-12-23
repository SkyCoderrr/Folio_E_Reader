import { describe, expect, it } from 'vitest';
import { pagedFrameCss } from './pagedCss';
import { pageRoom, READER_BAR_PX, READER_FOOTER_PX } from '../bars';
import {
  columnOfBox,
  columnOfX,
  isWheelNotch,
  marginZone,
  pagedGeometry,
  pagedKey,
  STEP_MS,
  stripFrameWidth,
  wholeLines,
  effectivePages,
  spreadGeometry,
  swipeTurn,
  tapZone,
  WheelPager,
} from './pagedMath';

const base = { viewportH: 1000, gapPx: 48, marginXPx: 48, room: { top: 40, bottom: 40 }, maxLineWidthPx: 648 as number | null };

describe('pagedGeometry: one page = one text column at every width (LM-03)', () => {
  it.each([480, 800, 1280, 1920, 2560, 3440, 5120])('one page at %i px shows exactly one column', (w) => {
    const g = pagedGeometry({ ...base, viewportW: w, cols: 1 });
    expect(g.cols).toBe(1);
    expect(g.frameW).toBe(g.textW); // the root is exactly one column wide
    // The clip box shows the column plus overhang, never any part of a neighbouring column.
    expect(g.clipLeft + g.clipW).toBeLessThanOrEqual(g.frameLeft + g.pitch);
    expect(g.clipLeft).toBeGreaterThanOrEqual(g.frameLeft - g.pitch + g.textW);
    const css = pagedFrameCss(g);
    expect(css).toContain('column-count: 1 !important');
    expect(css).toContain(`width: ${g.frameW}px !important`);
    expect(css).toContain(`column-width: ${g.textW}px !important`);
  });

  it('at 3440 px the column honours max line width and stays centred', () => {
    const g = pagedGeometry({ ...base, viewportW: 3440, cols: 1 });
    expect(g.textW).toBe(648);
    expect(g.frameLeft).toBe((3440 - 648) / 2);
    expect(g.textH).toBe(1000 - 80);
    // Even with no line-width cap the page is one (very wide) column, never two.
    const wide = pagedGeometry({ ...base, viewportW: 3440, maxLineWidthPx: null, cols: 1 });
    expect(wide.textW).toBe(3440 - 96);
    expect(pagedFrameCss(wide)).toContain('column-count: 1 !important');
  });

  it('two pages: a spread of two columns separated by both insets and the page gap', () => {
    const g = pagedGeometry({ ...base, viewportW: 1600, cols: 2 });
    expect(g.pageW).toBe(776);
    expect(g.textW).toBe(648);
    expect(g.colGap).toBe(776 - 648 + 48);
    expect(g.frameW).toBe(2 * 648 + g.colGap);
    expect(pagedFrameCss(g)).toContain('column-count: 2 !important');
    // The next spread's first column starts beyond the clip box.
    expect(g.frameLeft + 2 * g.pitch).toBeGreaterThanOrEqual(g.clipLeft + g.clipW);
  });

  it('two pages: the column pitch is the page pitch (page width + gap), so the strip steps by pages', () => {
    const g = pagedGeometry({ ...base, viewportW: 1600, cols: 2 });
    expect(g.pitch).toBe(g.pageW + g.gapPx);
    expect(g.frameLeft + g.pitch).toBe(g.spreadLeft + g.pitch + g.pageInset); // right page text
  });

  it('a section iframe is exactly its strip length, so it never covers the next section', () => {
    for (const cols of [1, 2] as const) {
      const g = pagedGeometry({ ...base, viewportW: 1600, cols });
      expect(stripFrameWidth(5, g)).toBe(5 * g.pitch);
      expect(stripFrameWidth(1, g)).toBeGreaterThanOrEqual(g.textW);
      expect(stripFrameWidth(0, g)).toBe(g.pitch);
    }
    // CSS never animates: the strip motion writes transforms itself (ADR-005).
    expect(pagedFrameCss(pagedGeometry({ ...base, viewportW: 1600, cols: 2 }))).not.toMatch(
      /transition|animation|scroll-behavior: smooth/,
    );
    expect(STEP_MS).toBeGreaterThanOrEqual(150);
    expect(STEP_MS).toBeLessThanOrEqual(200);
  });
});

describe('column bookkeeping', () => {
  const g = { pitch: 700, textW: 600 };
  it('maps a document x to its column', () => {
    expect(columnOfX(1401, g)).toBe(2);
    expect(columnOfX(1399.6, g)).toBe(2);
    expect(columnOfX(-5, g)).toBe(0);
    expect(columnOfX(599, g)).toBe(0);
  });
  it('what starts in the gap hangs out of the next column; a space at the end of a line does not', () => {
    expect(columnOfX(700 - 20, g)).toBe(1);
    expect(columnOfX(700 - 70, g)).toBe(1);
    expect(columnOfX(600, g)).toBe(0);
    expect(columnOfX(610, g)).toBe(0);
    expect(columnOfX(700, { pitch: 700, textW: 700 })).toBe(1); // no gap at all
    expect(columnOfX(699.6, { pitch: 700, textW: 700 })).toBe(1);
    expect(columnOfX(690, { pitch: 700, textW: 700 })).toBe(0);
  });
  it('without a gap, a line that begins just before a column and lies in it belongs to it', () => {
    const tight = { pitch: 600, textW: 600 };
    expect(columnOfBox({ left: 573, right: 800 }, tight)).toBe(1);
    expect(columnOfBox({ left: 573, right: 599 }, tight)).toBe(0);
    expect(columnOfBox({ left: 300, right: 1500 }, tight)).toBe(0); // too wide, but not hanging
  });
  it('one page: a hanging line start is not painted on the page before', () => {
    for (const marginXPx of [0, 16, 48]) {
      const p = pagedGeometry({ ...base, marginXPx, maxLineWidthPx: null, viewportW: 1280, cols: 1 });
      expect(p.clipLeft + p.clipW).toBeLessThanOrEqual(p.frameLeft + p.pitch - 96);
    }
  });
  it('the reading key is monotonic across columns', () => {
    const k = { ...g, textH: 900 };
    expect(pagedKey(10, 890, k)).toBeLessThan(pagedKey(701, 5, k));
    expect(pagedKey(610, 100, k)).toBeLessThan(pagedKey(10, 130, k)); // space at the end of a line
    expect(pagedKey(675, 5, k)).toBeLessThan(pagedKey(701, 30, k)); // hanging line at a page top
  });
});

describe('input', () => {
  it('tap zones: left third back, right third forward, middle nothing', () => {
    expect(tapZone(10, 0, 900)).toBe(-1);
    expect(tapZone(450, 0, 900)).toBe(0);
    expect(tapZone(890, 0, 900)).toBe(1);
    expect(tapZone(1250, 1000, 300)).toBe(1);
  });

  it('click zones are the margins, at least 48 px, and say when they reach into the text', () => {
    const g = { frameLeft: 300, frameW: 600 };
    expect(marginZone(299, 1200, g)).toEqual({ dir: -1, onText: false });
    expect(marginZone(300, 1200, g).dir).toBe(0);
    expect(marginZone(899, 1200, g).dir).toBe(0);
    expect(marginZone(900, 1200, g)).toEqual({ dir: 1, onText: false });
    const narrow = { frameLeft: 10, frameW: 460 };
    expect(marginZone(5, 480, narrow)).toEqual({ dir: -1, onText: false });
    expect(marginZone(40, 480, narrow)).toEqual({ dir: -1, onText: true });
    expect(marginZone(60, 480, narrow).dir).toBe(0);
    expect(marginZone(440, 480, narrow)).toEqual({ dir: 1, onText: true });
    // No margin: a strip at the very edge still turns the page, whatever is printed there.
    const none = { frameLeft: 0, frameW: 1280 };
    expect(marginZone(8, 1280, none)).toEqual({ dir: -1, onText: false });
    expect(marginZone(1270, 1280, none)).toEqual({ dir: 1, onText: false });
    expect(marginZone(1256, 1280, none)).toEqual({ dir: 1, onText: true });
  });

  it('swipes turn by distance or by speed; a flick back takes it back', () => {
    expect(swipeTurn(-130, 0, 700)).toBe(1);
    expect(swipeTurn(130, 0, 700)).toBe(-1);
    expect(swipeTurn(-100, 0, 700)).toBe(0);
    expect(swipeTurn(-100, 0, 400)).toBe(1); // a fifth of a narrow page
    expect(swipeTurn(-30, -0.5, 700)).toBe(1);
    expect(swipeTurn(-300, 0.5, 700)).toBe(0);
    expect(swipeTurn(0, 0, 700)).toBe(0);
  });

  it('a notch is a line/page delta, or a sizeable one after a pause', () => {
    expect(isWheelNotch(16, 1, 5)).toBe(true);
    expect(isWheelNotch(100, 0, 60)).toBe(true);
    expect(isWheelNotch(16.7, 0, 60)).toBe(true); // one line per notch at 200 %
    expect(isWheelNotch(100, 0, 16)).toBe(false);
    expect(isWheelNotch(4, 0, 500)).toBe(false);
  });

  /** Deterministic noise, as on a real touchpad. */
  const noise = (i: number): number => Math.sin(i * 12.9898) * 3;
  /** One swipe with inertia: quick rise, long decay, an event every 16 ms. */
  const swipe = (w: WheelPager, t0: number, ms: number, peak: number, late = -1): number => {
    const n = Math.round(ms / 16);
    let turns = 0;
    let t = t0;
    for (let i = 0; i < n; i++) {
      t += i === late ? 60 : 16;
      const px = peak * Math.min(1, (i + 1) / 5) * Math.exp((-3.5 * i) / n) + noise(i);
      turns += w.feed(Math.max(1, px), 0, t);
    }
    return turns;
  };

  it('wheel: one touchpad swipe is one page however long its inertia lasts (renderer-paged-4)', () => {
    for (const ms of [300, 700, 1000, 1300, 2000])
      for (const peak of [15, 30, 60, 120]) expect(swipe(new WheelPager(), 1000, ms, peak), `${ms} ms, ${peak} px`).toBe(1);
  });

  it('wheel: a dropped frame inside a swipe is not a new notch', () => {
    for (const late of [6, 12, 20, 35]) expect(swipe(new WheelPager(), 1000, 1300, 60, late), `frame ${late}`).toBe(1);
  });

  it('wheel: a second swipe turns a page although the inertia of the first still runs', () => {
    const w = new WheelPager();
    expect(swipe(w, 1000, 700, 40) + swipe(w, 1700, 700, 40)).toBe(2);
  });

  it('wheel: one notch turns one page; a continuous gesture (inertia) turns only one', () => {
    const w = new WheelPager();
    expect(w.feed(100, 0, 0)).toBe(1);
    let turns = 0;
    for (let t = 16; t < 600; t += 16) turns += Math.abs(w.feed(30, 0, t));
    expect(turns).toBe(0);
    expect(w.feed(100, 0, 1000)).toBe(1); // after a quiet gap
    expect(w.feed(-3, 1, 1400)).toBe(-1); // line mode: one 3-line notch = 48 px
  });

  /** Notches of a high-resolution wheel, each sent as `parts` equal events `within` ms apart. */
  const hiRes = (w: WheelPager, notches: number, every: number, parts: number, within = 8, notch = 100): number => {
    let turns = 0;
    for (let i = 0; i < notches; i++)
      for (let k = 0; k < parts; k++) turns += w.feed(notch / parts, 0, 1000 + i * every + k * within);
    return turns;
  };

  it('wheel: a high-resolution notch in several small events is one page, too', () => {
    for (const parts of [1, 2, 4, 8])
      for (const every of [100, 120, 150, 200, 300]) expect(hiRes(new WheelPager(), 6, every, parts), `${parts} parts, ${every} ms`).toBe(6);
    expect(hiRes(new WheelPager(), 6, 120, 8, 8, 100 / 1.5)).toBe(6); // 150 % display
    // Parts merged into one event by a slow frame, and a change of direction.
    const w = new WheelPager();
    expect([25, 50, 25].map((d, i) => w.feed(d, 0, i * 16))).toEqual([1, 0, 0]);
    expect([75, 25].map((d, i) => w.feed(d, 0, 120 + i * 16))).toEqual([1, 0]);
    expect([-25, -25, -50].map((d, i) => w.feed(d, 0, 240 + i * 16))).toEqual([-1, 0, 0]);
  });

  it('wheel: a high-resolution wheel turned without pauses is a page per notch of travel; spinning freely it is one', () => {
    const steady = (gap: number, n: number, px = 12.5): number => {
      const w = new WheelPager();
      let turns = 0;
      for (let i = 0; i < n; i++) turns += w.feed(px, 0, 1000 + i * gap);
      return turns;
    };
    expect(steady(16, 64)).toBe(8);
    expect(steady(60, 48)).toBe(6);
    expect(steady(8, 200, 25)).toBe(1);
    expect(steady(16, 100, 100)).toBe(1);
  });

  it('wheel: small deltas accumulate; direction changes reset', () => {
    const w = new WheelPager();
    expect(w.feed(15, 0, 0)).toBe(0);
    expect(w.feed(15, 0, 10)).toBe(0);
    expect(w.feed(15, 0, 20)).toBe(1);
    w.reset();
    expect(w.feed(15, 0, 1000)).toBe(0); // 25 px after a pause would be a notch
    expect(w.feed(-25, 0, 1010)).toBe(0);
    expect(w.feed(-25, 0, 1020)).toBe(-1);
  });
});

describe('wholeLines / pagedGeometry lineHeightPx (t24u: no uneven empty band at the bottom)', () => {
  const lh = 35;
  it.each([800, 1032, 1080, 1440, 2160])('at %i px tall the text box is whole lines and the margins match', (h) => {
    const g = pagedGeometry({ ...base, viewportH: h, viewportW: 1920, cols: 2, lineHeightPx: lh });
    expect(g.textH % lh).toBe(0);
    expect(g.textH).toBeLessThanOrEqual(h - 80);
    const top = g.textTop;
    const bottom = h - g.textTop - g.textH;
    expect(top).toBeGreaterThanOrEqual(40);
    expect(Math.abs(bottom - top)).toBeLessThanOrEqual(1);
    expect(h - bottom - top).toBe(g.textH); // nothing else is lost
  });
  it('no line height keeps the plain geometry; tiny pages are left alone', () => {
    expect(pagedGeometry({ ...base, viewportW: 1920, cols: 2 }).textH).toBe(920);
    expect(wholeLines(40, 60, 35)).toEqual({ textTop: 40, textH: 60 });
    expect(wholeLines(40, 920, 35)).toEqual({ textTop: 40 + 5, textH: 910 });
  });
  // t28u/t30u: the owner's second display (2560x1600 at 150 %) gives fractional CSS viewports when
  // maximized (1019.33) and in F11 (1067.33). The page box must stay centred there too: the strip
  // he saw is native (see .agent-logs, fb3), not a lopsided page box.
  it.each([
    [1707.33, 1019.33],
    [1707.33, 1067.33],
    [1920, 1032],
    [1920, 1080],
  ])('at %f x %f (maximized / F11, 100 %% and 150 %%) top and bottom margins match', (w, h) => {
    for (const cols of [1, 2] as const) {
      const g = pagedGeometry({ ...base, viewportH: h, viewportW: w, cols, lineHeightPx: lh });
      const bottom = h - g.textTop - g.textH;
      expect(g.textH % lh).toBe(0);
      expect(Math.abs(bottom - g.textTop)).toBeLessThanOrEqual(1.5);
      expect(bottom).toBeLessThan(base.room.bottom + lh); // never a line-sized empty band
    }
  });
  it('fractional line heights never lose a line to rounding', () => {
    const w = wholeLines(40, 952, 28.875);
    expect(Math.floor(w.textH / 28.875)).toBe(Math.floor(952 / 28.875));
  });
});

const spreadBase = { viewportW: 1600, viewportH: 900, gapPx: 48, marginXPx: 48, room: { top: 40, bottom: 40 }, maxLineWidthPx: 720 };

describe('room for the bars', () => {
  it.each([[40, 1.2, 800], [0, 1.75, 800], [150, 1.75, 800], [0, 1.4, 613.5]])(
    'margin %i, line height %f, %f px tall: the text ends where the footer begins, and keeps a larger margin',
    (marginY, lineHeight, h) => {
      for (const cols of [1, 2] as const) {
        const at = (kept: boolean) =>
          pagedGeometry({ ...base, viewportH: h, viewportW: 1280, cols, lineHeightPx: 20 * lineHeight, room: pageRoom(marginY, kept) });
        const g = at(true);
        expect(g.textTop).toBeGreaterThanOrEqual(Math.max(READER_BAR_PX, marginY));
        expect(Math.floor(h) - g.textTop - g.textH).toBeGreaterThanOrEqual(Math.max(READER_FOOTER_PX, marginY));
        // Bars that come and go take no room: the margins are what was chosen, and both are the same.
        const plain = at(false);
        expect(plain.textTop).toBeLessThan(marginY + 20 * lineHeight);
        expect(Math.abs(Math.floor(h) - 2 * plain.textTop - plain.textH)).toBeLessThanOrEqual(1);
        expect(plain.pitch).toBe(g.pitch);
      }
    },
  );
});

describe('spreadGeometry (two pages across the viewport)', () => {
  it('splits the viewport into two pages, each one viewport tall', () => {
    const g = spreadGeometry(spreadBase);
    expect(g.pageH).toBe(900);
    expect(g.rowH).toBe(948);
    expect(g.pageW).toBe(776); // (1600 − 48) / 2
    expect(g.textW).toBe(680); // 776 − 2·48, under the 720 cap
    expect(g.pageInset).toBe(48);
    expect(g.colGap).toBe(144); // 48 + 48 gap + 48
    expect(g.frameLeft).toBe(48);
    expect(g.frameW).toBe(2 * 680 + 144);
    expect(g.textH).toBe(820);
  });

  it('caps the text column at maxLineWidth and centres it in each page', () => {
    const g = spreadGeometry({ ...spreadBase, viewportW: 2560 });
    expect(g.pageW).toBe(1256);
    expect(g.textW).toBe(720);
    const rightTextX = g.frameLeft + g.textW + g.colGap;
    expect(rightTextX).toBe(g.spreadLeft + g.pageW + g.gapPx + g.pageInset);
    expect(g.frameLeft + g.frameW).toBe(g.spreadLeft + 2 * g.pageW + g.gapPx - g.pageInset);
  });

  it('fills the page when maxLineWidth is null, never exceeds the viewport', () => {
    for (const w of [301, 999, 1601, 3441]) {
      const g = spreadGeometry({ ...spreadBase, viewportW: w, maxLineWidthPx: null });
      expect(2 * g.pageW + g.gapPx).toBeLessThanOrEqual(w);
      expect(g.textW).toBeLessThanOrEqual(g.pageW);
      expect(g.textW).toBeGreaterThan(0);
    }
  });

  it('shrinks the vertical margins on very short viewports', () => {
    const g = spreadGeometry({ ...spreadBase, viewportH: 100 });
    expect(g.textH).toBeGreaterThanOrEqual(48);
    expect(g.textH + 2 * g.textTop).toBe(100);
  });
});

describe('narrow-window fallback (FR-LM-3, LM-04, LM-07)', () => {
  it('two pages show one page below minSpreadWidthPx and two again at or above it', () => {
    expect(effectivePages(2, 999, 1000)).toBe(1);
    expect(effectivePages(2, 1000, 1000)).toBe(2);
    expect(effectivePages(2, 3440, 1000)).toBe(2);
    expect(effectivePages(2, 1500, 1600)).toBe(1);
  });

  it('never shows two pages for a one-page request, at any width', () => {
    for (const w of [480, 1000, 2560, 3440, 10000]) expect(effectivePages(1, w, 600)).toBe(1);
  });

  it('one page: a single text column as wide as the viewport allows, centred', () => {
    const g = spreadGeometry({ ...spreadBase, viewportW: 900, cols: 1 });
    expect(g.cols).toBe(1);
    expect(g.pageW).toBe(900);
    expect(g.spreadLeft).toBe(0);
    expect(g.textW).toBe(720);
    expect(g.frameW).toBe(g.textW);
    expect(g.frameLeft).toBe(90);
  });

});
