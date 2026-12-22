/** The view has to rest at the end this long before one more "next page" asks for the end panel. */
const REST_MS = 300;

/**
 * Tells turning the last page from asking for a page after it. Paging quickly to the end must not
 * throw the end panel at the reader: they get it only by asking for more while the end is at rest.
 */
export class EndOfBook {
  #since: number | null = null;
  #now: () => number;
  constructor(now: () => number = () => performance.now()) {
    this.#now = now;
  }
  /** The renderer reported a position. */
  relocated(atEnd: boolean): void {
    if (!atEnd) this.#since = null;
    else this.#since ??= this.#now();
  }
  rests(): boolean {
    return this.#since !== null && this.#now() - this.#since >= REST_MS;
  }
}
