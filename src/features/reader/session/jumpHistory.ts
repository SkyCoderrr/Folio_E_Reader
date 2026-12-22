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
  offer: boolean;
}

const LIMIT = 50;
/** A jump shorter than this many screens is just scrolling: the old place is still in sight. */
const NEAR_SCREENS = 1;
/** Reading this many screens on from where a jump landed settles it: the pill goes. */
const READ_ON_SCREENS = 2;

/**
 * Where the reader jumped from (Contents, bookmarks, links in the text, Home/End, the scrubber, go
 * to position), so that a jump never costs them their place.
 *
 * A jump has two halves: `begin(from)` when it starts, and `relocated(...)` when the renderer
 * reports where it arrived. A link inside the book has only the second half, because the renderer
 * follows it by itself: a 'goto' relocation nobody announced is such a link.
 *
 * Hopping from place to place without reading in between (looking for a chapter in Contents) keeps
 * one entry, the page the reader left, so one step back always returns to it.
 */
export class JumpHistory {
  #back: Locator[] = [];
  #forward: Locator[] = [];
  #pending: Locator | null = null;
  /** true while a step of the history itself is on its way; its arrival is not a new jump. */
  #stepping = false;
  /** Where the last jump arrived; null once the reader has read on from there. */
  #landed: Locator | null = null;
  #offer = false;
  #screens: (a: Locator, b: Locator) => number;

  /** `screens`: roughly how many screens of text lie between two places. */
  constructor(screens: (a: Locator, b: Locator) => number, restored?: JumpSnapshot) {
    this.#screens = screens;
    if (!restored) return;
    this.#back = [...restored.back];
    this.#landed = restored.landed;
    this.#offer = restored.offer && this.#back.length > 0;
  }

  view(): JumpHistoryView {
    return {
      back: this.#back.at(-1)?.progress ?? null,
      forward: this.#forward.at(-1)?.progress ?? null,
      offer: this.#offer,
    };
  }

  snapshot(): JumpSnapshot {
    return { back: [...this.#back], landed: this.#landed, offer: this.#offer };
  }

  /** A jump starts here. A second one before the first arrives still leaves from the first place. */
  begin(from: Locator): void {
    this.#stepping = false;
    this.#pending ??= from;
  }

  /** The reader moved by themselves: a jump that has not arrived by now never went anywhere. */
  cancel(): void {
    this.#pending = null;
  }

  /** One step back or forward from `from`: the place to go to, or null when there is none. */
  step(direction: 'back' | 'forward', from: Locator): Locator | null {
    const [take, give] = direction === 'back' ? [this.#back, this.#forward] : [this.#forward, this.#back];
    const to = take.pop();
    if (!to) return null;
    give.push(from);
    this.#pending = null;
    this.#stepping = true;
    this.#landed = null;
    this.#offer = false;
    return to;
  }

  /** The renderer reports a position; `before` is the last one it reported. */
  relocated(at: Locator, arrived: boolean, before: Locator | null): void {
    if (arrived) {
      const from = this.#pending ?? before;
      const stepping = this.#stepping;
      this.#pending = null;
      this.#stepping = false;
      if (!stepping && from) this.#commit(from, at);
      return;
    }
    // Home/End glide there when the target is close: they arrive as ordinary scrolling.
    if (this.#pending && this.#screens(this.#pending, at) >= NEAR_SCREENS) {
      const from = this.#pending;
      this.#pending = null;
      this.#commit(from, at);
    } else if (this.#landed && this.#screens(this.#landed, at) >= READ_ON_SCREENS) {
      this.#landed = null;
      this.#offer = false;
    }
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
    this.#landed = this.#landed && fix(this.#landed);
  }

  #commit(from: Locator, at: Locator): void {
    if (this.#screens(from, at) < NEAR_SCREENS) return;
    const passingThrough = this.#landed !== null && this.#screens(from, this.#landed) < NEAR_SCREENS;
    if (!passingThrough || this.#back.length === 0) this.#back.push(from);
    if (this.#back.length > LIMIT) this.#back.shift();
    this.#forward = [];
    const origin = this.#back.at(-1)!;
    if (this.#screens(origin, at) < NEAR_SCREENS) {
      // Back where they started by another way (a footnote's own return link): nothing to undo.
      this.#back.pop();
      this.#landed = null;
      this.#offer = false;
      return;
    }
    this.#landed = at;
    this.#offer = true;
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
