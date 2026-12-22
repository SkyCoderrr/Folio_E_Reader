/**
 * After a long jump the eye has to find the line it was for: for a moment a small tick stands in
 * the margin beside it (ArrivalTick). It belongs to the line, so it moves with the text, and goes
 * with it. Not for the edges of a chapter or the book, where the line is plain to see, and not for
 * search matches, which are marked themselves.
 */
import type { Locator } from '@contract/types';
import type { LocatorRect } from '../../../engine/renderers/locatorRect';

/** The tick, in px from the top left of the reading surface. */
export interface Cue {
  /** Another one for each jump: the fading starts again. */
  id: number;
  left: number;
  top: number;
  height: number;
}

/** How long it is there, the fading included (ArrivalTick.module.css). */
export const CUE_MS = 2400;
/** Between the text and the bookmark marks (ReaderSession: 18 px out, 10 px wide). */
const OUT_PX = 7;
/** A jump can lead to a picture: the tick stays a tick. */
const MAX_HEIGHT_PX = 64;

export class ArrivalCue {
  readonly #changed: () => void;
  #at: Locator | null = null;
  #id = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(changed: () => void) {
    this.#changed = changed;
  }

  show(at: Locator): void {
    this.#at = at;
    this.#id++;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(this.clear, CUE_MS);
    this.#changed();
  }

  clear = (): void => {
    clearTimeout(this.#timer);
    if (!this.#at) return;
    this.#at = null;
    this.#changed();
  };

  /** Where it stands now. A line that is out of sight has no tick any more. */
  place(rectOf: (at: Locator) => LocatorRect | null, surface: DOMRect): Cue | null {
    const rect = this.#at && rectOf(this.#at);
    if (!rect) {
      this.#at = null;
      return null;
    }
    return {
      id: this.#id,
      left: Math.max(2, rect.marginLeft - surface.left - OUT_PX),
      top: rect.top - surface.top,
      height: Math.min(MAX_HEIGHT_PX, rect.bottom - rect.top),
    };
  }
}

export const sameCue = (a: Cue | null, b: Cue | null): boolean =>
  a === b || (!!a && !!b && a.id === b.id && a.left === b.left && a.top === b.top && a.height === b.height);
