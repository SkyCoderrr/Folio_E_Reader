import type { Locator } from '@contract/types';

/** What the reader UI needs: the progress each step leads to, and whether to offer the Back pill. */
export interface JumpHistoryView {
  back: number | null;
  forward: number | null;
  /** The reader has just jumped and has not read on yet: show "Back to 12%". */
  offer: boolean;
}

/** Everything worth keeping while the book is closed. */
export interface JumpSnapshot {
  back: readonly Locator[];
  landed: Locator | null;
  read: boolean;
  offer: boolean;
}

/** Asked about the view as it is now; the session answers from the laid-out text. */
export interface JumpView {
  /** How many page turns away a place is; Infinity when it is not even loaded. */
  pagesAway(at: Locator): number;
  /** Part of the view that starts at this place is still on screen. */
  inSight(at: Locator): boolean;
}

const LIMIT = 50;
const samePlace = (a: Locator, b: Locator): boolean =>
  a.sectionIndex === b.sectionIndex && a.charOffset === b.charOffset && a.cfi === b.cfi;
/** A page turn, in pagesAway: a turn at the end of the book or a wheel can fall a little short. */
const A_PAGE = 0.75;
/** Turning this many pages on from where a jump landed settles it: the pill goes. */
const PILL_PAGES = 1.75;
/** The page a jump landed on has been read, not looked at, when it was in front of the reader this long. */
export const READ_MS = 12_000;

/**
 * Where the reader jumped from (Contents, bookmarks, links in the text, Home/End, the scrubber, go
 * to position), so that a jump never costs them their place.
 *
 * A jump has two halves: `begin(from)` when it starts, and `arrived(...)` when the renderer reports
 * where it went. A link inside the book has only the second half, because the renderer follows it by
 * itself: an arrival nobody announced is such a link. A step of the history itself also counts only
 * once it has arrived: a chapter that cannot be loaded must not use up the way back.
 *
 * Hopping from place to place without reading in between (looking for a chapter in Contents) keeps
 * one entry, the page the reader left, so one step back always returns to it. Reading is turning a
 * page away from where the jump landed, or staying there for READ_MS.
 *
 * Going from match to match in a search is one jump, however many there are and however close
 * together: all of them start from the page the reader was on before the first, or from the match
 * they last read on at.
 */
export class JumpHistory {
  #back: Locator[] = [];
  #forward: Locator[] = [];
  #pending: Locator | null = null;
  /** The jump under way is a glide: it arrives as ordinary scrolling. */
  #gliding = false;
  /** A step of the history on its way, `count` entries far. */
  #step: { direction: 'back' | 'forward'; from: Locator; count: number } | null = null;
  /** A search being stepped through: the page it was started from, and where it is now. */
  #trail: { from: Locator; at: Locator } | null = null;
  /** Where the last jump arrived, until the reader is well past it. */
  #landed: Locator | null = null;
  /** They read there: it is a place to come back to, not one passed through. */
  #read = false;
  /** How long the text has been in front of the reader since then. */
  #stayedMs = 0;
  #offer = false;
  #view: JumpView;

  constructor(view: JumpView, restored?: JumpSnapshot) {
    this.#view = view;
    if (!restored) return;
    this.#back = [...restored.back];
    this.#landed = restored.landed;
    this.#read = restored.read;
    this.#offer = restored.offer && this.#back.length > 0;
  }

  view(): JumpHistoryView {
    return {
      back: this.#back.at(-1)?.progress ?? null,
      forward: this.#forward.at(-1)?.progress ?? null,
      offer: this.#offer,
    };
  }

  /** Where one step back leads. */
  backTo(): Locator | null {
    return this.#back.at(-1) ?? null;
  }

  snapshot(): JumpSnapshot {
    return { back: [...this.#back], landed: this.#landed, read: this.#read, offer: this.#offer };
  }

  /**
   * A jump starts here. A second one before the first arrives still leaves from the first place.
   * `match`: it goes to a search match, and on from the last one unless the reader has read on.
   */
  begin(from: Locator, match = false): void {
    this.#readOn(); // a page turned just now may not have been reported yet
    this.#step = null;
    this.#gliding = false;
    if (!match) this.#trail = null;
    else if (!this.#trail || (this.#landed && this.#read) || this.#view.pagesAway(this.#trail.at) >= A_PAGE)
      this.#trail = { from, at: from };
    this.#pending ??= this.#trail?.from ?? from;
  }

  /** The reader moved by themselves: a jump that has not arrived by now never went anywhere. */
  cancel(): void {
    this.#pending = null;
  }

  /** The place cannot be shown: nothing has changed, and the way back is still there. */
  failed(): void {
    this.#pending = null;
    this.#step = null;
  }

  /** The place is close, and the view glides there instead of being put there. */
  glides(at: Locator): void {
    if (this.#step) this.arrived(at, null);
    else this.#gliding = this.#pending !== null;
  }

  /**
   * One step back or forward from `from`: the place to go to, or null when there is none. Pressed
   * again before the first step arrives, it goes one further.
   */
  step(direction: 'back' | 'forward', from: Locator): Locator | null {
    const entries = direction === 'back' ? this.#back : this.#forward;
    const under = this.#step?.direction === direction ? this.#step : null;
    const count = Math.min(entries.length, (under?.count ?? 0) + 1);
    if (!count) return null;
    this.#pending = null;
    this.#trail = null;
    this.#step = { direction, from: under?.from ?? from, count };
    return entries.at(-count)!;
  }

  /** The renderer put the view at a place it was sent to; `before` is the last one it reported. */
  arrived(at: Locator, before: Locator | null): void {
    if (!this.#pending) this.#trail = null; // a link in the text
    else if (this.#trail) this.#trail.at = at;
    const from = this.#pending ?? before;
    this.#pending = null;
    if (this.#step) this.#stepped();
    else if (from) this.#commit(from, at);
  }

  /** The view moved by scrolling or turning pages. */
  scrolled(at: Locator): void {
    if (!this.#pending) return this.#readOn();
    if (!this.#gliding) return; // the place is still loading; this is the rest of earlier scrolling
    const from = this.#pending;
    this.#pending = null;
    this.#commit(from, at);
  }

  /** The text was in front of the reader for this much longer. */
  stayed(ms: number): void {
    this.#stayedMs += ms;
    if (this.#landed && this.#stayedMs >= READ_MS) this.#read = true;
  }

  /** The reader put the pill away; Alt+Left still works. */
  dismiss(): void {
    this.#offer = false;
  }

  /** The book was measured: progress values now have another basis. */
  rescale(progressOf: (at: Locator) => number): void {
    const fix = (at: Locator): Locator => ({ ...at, progress: progressOf(at) });
    this.#back = this.#back.map(fix);
    this.#forward = this.#forward.map(fix);
    this.#pending = this.#pending && fix(this.#pending);
    this.#step = this.#step && { ...this.#step, from: fix(this.#step.from) };
    this.#landed = this.#landed && fix(this.#landed);
    this.#trail = this.#trail && { from: fix(this.#trail.from), at: fix(this.#trail.at) };
  }

  #stepped(): void {
    const { direction, from, count } = this.#step!;
    const [take, give] = direction === 'back' ? [this.#back, this.#forward] : [this.#forward, this.#back];
    let place = from;
    for (let i = 0; i < count; i++) {
      give.push(place);
      place = take.pop()!;
    }
    this.#step = null;
    this.#settle();
  }

  #readOn(): void {
    if (!this.#landed) return;
    const pages = this.#view.pagesAway(this.#landed);
    if (pages >= A_PAGE) this.#read = true;
    if (pages >= PILL_PAGES) this.#settle();
  }

  #settle(): void {
    this.#landed = null;
    this.#offer = false;
  }

  #commit(from: Locator, at: Locator): void {
    if (this.#view.inSight(from)) {
      if (!this.#trail) return;
      const last = this.#back.at(-1);
      if (last && samePlace(last, from)) {
        // The search came round to the page it was started from: nothing to undo.
        this.#back.pop();
        this.#settle();
      } else if (this.#landed && !this.#read) this.#land(at);
      return;
    }
    const passingThrough = this.#landed !== null && !this.#read;
    if (!passingThrough || this.#back.length === 0) this.#back.push(from);
    if (this.#back.length > LIMIT) this.#back.shift();
    this.#forward = [];
    if (this.#view.inSight(this.#back.at(-1)!)) {
      // Back where they started by another way (a footnote's own return link): nothing to undo.
      this.#back.pop();
      return this.#settle();
    }
    this.#land(at);
    this.#offer = true;
  }

  #land(at: Locator): void {
    this.#landed = at;
    this.#read = false;
    this.#stayedMs = 0;
  }
}

/**
 * Histories of the books closed since the app started: leaving a book right after a jump and
 * opening it again still offers the way back. Memory only: durable UI state belongs behind a
 * contract command (commands.md, rule 7), and there is none for this.
 */
const closed = new Map<string, JumpSnapshot>();
export const closedHistories = {
  keep: (bookId: string, snapshot: JumpSnapshot): void => {
    if (snapshot.back.length) closed.set(bookId, snapshot);
    else closed.delete(bookId);
  },
  take: (bookId: string): JumpSnapshot | undefined => closed.get(bookId),
  /** Tests. */
  reset: (): void => closed.clear(),
};
