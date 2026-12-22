/** The view has to rest at the end this long before one more "next page" asks for the end panel. */
const REST_MS = 300;
/** Requests closer together than this are one go: a spinning wheel, a key held down. */
const GESTURE_MS = 400;

/**
 * Tells turning the last page from asking for a page after it. Paging quickly to the end must not
 * throw the end panel at the reader: they get it only by asking for more while the end is at rest.
 */
export class EndOfBook {
  #since: number | null = null;
  #asked = -Infinity;
  #now: () => number;
  constructor(now: () => number = () => performance.now()) {
    this.#now = now;
  }
  /** The renderer reported a position. */
  relocated(atEnd: boolean): void {
    if (!atEnd) this.#since = null;
    else this.#since ??= this.#now();
  }
  /** The next page was asked for at the end; true when that means the end panel. */
  asked(): boolean {
    const now = this.#now();
    const fresh = now - this.#asked >= GESTURE_MS;
    this.#asked = now;
    return fresh && this.#since !== null && now - this.#since >= REST_MS;
  }
}
