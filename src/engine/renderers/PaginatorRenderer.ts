import { locatorRange, locatorViewportRect } from './locatorRect';
/**
 * PaginatorRenderer (PRD FR-LM-3, §10.4 step 6; ADR-004, ADR-005): every page-based layout.
 *   paged + 1 page          → one page per view; a turn slides the strip by one page (~180 ms).
 *   any flow + 2 pages      → the two-page FILMSTRIP (owner decision t20u, ADR-005): two pages side
 *                             by side; every advance moves ONE page (left page slides out, right
 *                             page moves into the left slot, the next page enters on the right).
 *                             Held arrow keys and continuous wheel move the strip continuously and
 *                             settle on a page boundary. Below layout.minSpreadWidthPx it shows one
 *                             page and keeps the same behaviour.
 * The mounted sections form one horizontal strip of columns (paged/stripMath.ts), so a chapter's
 * last page and the next chapter's first page can sit side by side and a step never waits.
 * Motion is transform-only (paged/stripMotion.ts); prefers-reduced-motion = instant steps.
 * Own column pagination instead of foliate-js's paginator: foliate's iframes need `allow-scripts`
 * (PRD §10.4 step 2 forbids it) and its turns wait on animation/timers (ADR-004).
 *
 * A page target (smoothScroller's PagedTarget, kind 'paged'): page(±1) steps one page; a key press
 * is holdStart/holdMove/holdEnd (one page per press in paged + 1, repeated by the smoothScroller
 * while held; continuous motion while held in the filmstrip, also across section boundaries);
 * goToSectionEdge = first/last page(s) of a section. The wheel, clicks in the margins, taps and
 * swipes are handled here (paged/pagedPointer.ts). A section that cannot be shown is a page that
 * says so (paged/placeholderFrame.ts), never a wall.
 */
import type { Locator } from '@contract/types';
import { edgeTarget, endSection, firstOf, lastBefore, type ChapterEdge } from './chapterEdge';
import type { BookSource } from '../book/BookSource';
import type { FrameClock } from '../input/scrollAnimation';
import type { CompiledStyle } from '../style/types';
import { pageRoom } from './bars';
import { forwardCtrlWheel, forwardKey } from './flow/eventForward';
import { anchorCfi, isBookEnd, locatorAttempts, locatorOf, type Anchor, type LocatorBridge } from './flow/flowAnchor';
import { beforeEnd, clamp } from './flow/flowMath';
import type { SectionFrame } from './flow/sectionFrame';
import { EdgeHints } from './paged/edgeHints';
import { columnOfTarget, firstVisibleInColumn } from './paged/pagedAnchor';
import { PagedFrames, type PageRules } from './paged/pagedFrames';
import {
  DEFAULT_MIN_SPREAD_WIDTH_PX,
  effectivePages,
  isWheelNotch,
  marginZone,
  swipeTurn,
  tapZone,
  WheelPager,
  type PagedGeometry,
} from './paged/pagedMath';
import { PagedPointer } from './paged/pagedPointer';
import { locateColumn, stripBounds, visibleSections, type StripBlock, type StripBounds } from './paged/stripMath';
import { StripMotion } from './paged/stripMotion';
import { PinSet, prefersReducedMotion, RendererEmitter } from './rendererParts';
import type { GoToTarget, RelocateReason, Renderer, RendererEventMap, RendererEventName } from './Renderer';

export { isForwardedEvent } from './flow/eventForward';

export interface PaginatorRendererOptions {
  /** reader.pagesPerView (default 1). 2 = the filmstrip (opt-in); one page below minSpreadWidthPx. */
  pagesPerView?: 1 | 2;
  /** layout.minSpreadWidthPx (default 1000). */
  minSpreadWidthPx?: number;
  /** chrome.pinned (default false): the bars stay over the pages, which leave room for them. */
  barsKept?: boolean;
  locatorBridge?: LocatorBridge;
  keyTarget?: EventTarget;
  /** Accepted for option parity with FlowRenderer and ignored: pages move whole. */
  pageOverlapLines?: number;
  /** Tests: frame clock for the strip motion, and the reduced-motion source. */
  clock?: FrameClock;
  reducedMotion?: () => boolean;
}

export interface PaginatorDebugStats {
  mounted: number[];
  geometry: PagedGeometry;
  /** Section and in-section column of the left page the view rests on (or is moving to). */
  index: number;
  column: number;
  columns: number;
  sticky: boolean;
  moving: boolean;
}

/** Placement inside a mounted section: the left page's column and the exact target character. */
type ColumnPick = (f: SectionFrame) => { column: number; range: Range | null } | null;

const EMPTY: Locator = { sectionIndex: 0, cfi: null, charOffset: 0, globalCharOffset: null, progress: 0, snippet: '' };
/** Filmstrip wheel: travel that starts a step, and the quiet time that ends a wheel gesture. */
const WHEEL_START_PX = 40;
const WHEEL_QUIET_MS = 160;
/** Longest a jump to the last page waits for the page beside it. */
const NEIGHBOUR_WAIT_MS = 1000;

/**
 * When an input event happened, on one time line for every section document. Not performance.now():
 * after a slow frame, queued events are handled in one go and their real spacing would be lost.
 */
const eventTime = (e: UIEvent): number => e.timeStamp + (e.view?.performance.timeOrigin ?? 0);

interface Next {
  /** 'again': a section behind its placeholder. The pages can be turned meanwhile, which calls it off. */
  kind: 'jump' | 'turn' | 'again';
  signal?: AbortSignal;
}

interface Hold {
  dir: 1 | -1;
  source: 'key' | 'wheel';
}

export class PaginatorRenderer implements Renderer {
  /** Page target: held keys and auto-scroll turn pages (input/smoothScroller.ts, autoScroller.ts). */
  readonly kind = 'paged' as const;
  #requested: 1 | 2;
  #minSpread: number;
  #barsKept: boolean;
  #opts: PaginatorRendererOptions;
  #book: BookSource | null = null;
  #style: CompiledStyle | null = null;
  #frames: PagedFrames | null = null;
  #events = new RendererEmitter('PaginatorRenderer');
  #pins = new PinSet();
  #wheel = new WheelPager();
  #motion: StripMotion;
  #sizes: number[] = [];
  /** Strip base: the section whose first column is x = 0 (the left page's section at rest). */
  #base = -1;
  /**
   * What is being loaded to be shown next; the newest one counts. It can be a page turn of its own
   * into the next section, so this is not only where the reader was sent to (`signal`).
   */
  #next: Next | null = null;
  #section = -1;
  #lastKey = '';
  #hold: Hold | null = null;
  #wheelSum = 0;
  #wheelEnd = 0;
  #lastWheel = -Infinity;
  /** The exact character a navigation/restore targeted; reported while it is in view. */
  #sticky: { index: number; range: Range } | null = null;
  /** Range of the last reported position: keeps it in view when its section reflows. */
  #viewAnchor: { index: number; range: Range } | null = null;
  /** The position asked for in a section that could not be shown: kept, and used by "Try again". */
  #lost: { index: number; locator: Locator } | null = null;
  /** A finger is moving the page. */
  #dragging = false;
  #pointer: PagedPointer;
  #hints: EdgeHints | null = null;
  #shownPages: 1 | 2 = 1;
  #lastSize = { w: 0, h: 0 };
  #resizeRaf = 0;
  #resizeEnd = 0;
  #ro: ResizeObserver | null = null;
  #off: Array<() => void> = [];

  constructor(o: PaginatorRendererOptions = {}) {
    this.#opts = o;
    this.#requested = o.pagesPerView === 2 ? 2 : 1;
    this.#minSpread = o.minSpreadWidthPx ?? DEFAULT_MIN_SPREAD_WIDTH_PX;
    this.#barsKept = o.barsKept ?? false;
    this.#motion = new StripMotion(
      (x) => this.#apply(x),
      () => this.#settled(),
      o.clock,
    );
    this.#pointer = new PagedPointer({
      zoneAt: (x, touch, onWord) => this.#zoneAt(x, touch, onWord),
      turn: (dir) => this.page(dir),
      hover: (x, onWord) => this.#hover(x, onWord),
      hasSelection: () => this.#frames?.showsSelection() ?? false,
      clearSelection: () => this.#frames?.clearSelection(),
      dragStart: () => this.#dragStart(),
      drag: (dx) => this.#drag(dx),
      dragEnd: (dx, velocity) => this.#dragEnd(dx, velocity),
    });
  }

  /** Two pages requested: the filmstrip (continuous held motion), also in the one-page fallback. */
  get #filmstrip(): boolean {
    return this.#requested === 2;
  }

  async mount(el: HTMLElement, book: BookSource, css: CompiledStyle, at?: Locator): Promise<void> {
    if (this.#frames) throw new Error('PaginatorRenderer already mounted');
    this.#book = book;
    this.#style = css;
    this.#sizes = book.sections.map((s) => Math.max(0, s.size || 0));
    const target = (): EventTarget => this.#opts.keyTarget ?? el;
    const rules: PageRules = {
      cols: (w) => effectivePages(this.#requested, w, this.#minSpread),
      room: (marginYPx) => pageRoom(marginYPx, this.#barsKept),
    };
    const frames = new PagedFrames(el, book, css, css.pageGapPx, rules, {
      frame: {
        onKey: (e) => forwardKey(e, target()),
        onWheel: (e) => (e.ctrlKey ? forwardCtrlWheel(e, target()) : this.#onWheel(e)),
      },
      onSectionReady: (f) => {
        if (f.doc && !frames.isPlaceholder(f.index)) this.#events.emit('load', { index: f.index, doc: f.doc });
        this.#keepInBounds();
      },
      onReflow: (f) => {
        this.#onReflow(f);
        this.#events.emit('layout', null);
      },
      listen: (f, doc) => this.#pointer.attach(doc, doc, () => f.iframe.getBoundingClientRect().left),
      onReplace: () => this.#comeToRest(),
      onRetry: (i) => this.#retry(i),
    });
    this.#frames = frames;
    this.#shownPages = frames.geometry.cols;
    this.#events.emit('spread', { pagesPerView: this.#shownPages, requested: this.#requested });
    const root = frames.root;
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) this.#onWheel(e);
    };
    const onLeave = (): void => this.#hints?.show(0);
    root.style.touchAction = 'pan-y'; // horizontal swipes are page turns
    root.addEventListener('wheel', onWheel, { passive: true });
    root.addEventListener('pointerleave', onLeave);
    this.#hints = new EdgeHints(root);
    this.#hints.setColor(css.notice.mark);
    this.#off.push(
      () => root.removeEventListener('wheel', onWheel),
      () => root.removeEventListener('pointerleave', onLeave),
      this.#pointer.attach(root, null, () => 0),
      () => this.#hints?.destroy(),
    );
    this.#lastSize = { w: root.clientWidth, h: root.clientHeight };
    this.#ro = new ResizeObserver(() => this.resize());
    this.#ro.observe(root);
    if (!(at && (await this.#goToLocator(at, 'mount')))) {
      await this.#navigate(0, () => ({ column: 0, range: null }), 'mount');
    }
  }

  async setStyle(css: CompiledStyle): Promise<void> {
    this.#style = css;
    this.#hints?.setColor(css.notice.mark);
    this.#relayout('style');
  }

  async goTo(target: GoToTarget, signal?: AbortSignal): Promise<void> {
    if (!('href' in target)) {
      await this.#goToLocator(target, 'goto', signal);
      return;
    }
    const r = this.#book?.resolveHref(target.href);
    if (!r || r.index < 0 || r.index >= this.sectionCount) {
      console.warn(`[PaginatorRenderer] unresolved href ${target.href}`);
      return;
    }
    await this.#navigate(r.index, (f) => {
      const t = f.doc && r.anchor ? r.anchor(f.doc) : null;
      if (!t) return this.#startOf(f);
      // An empty anchor can be left behind at the foot of the page before its heading.
      const range = firstOf(f, t);
      return { column: columnOfTarget(range ?? t, this.#g()) ?? 0, range };
    }, 'goto', signal);
  }

  getLocatorRect(locator: Locator) {
    const frames = this.#frames;
    return locatorViewportRect(
      locator,
      (i) => frames?.frameAt(i) ?? null,
      frames?.clip ?? null,
      this.#opts.locatorBridge,
      frames?.geometry,
    );
  }

  pagesAway(locator: Locator): number {
    const frames = this.#frames;
    const b = this.#bounds();
    const place = frames && locatorRange(locator, (i) => frames.frameAt(i), this.#opts.locatorBridge);
    const start = place ? b?.block.starts.get(place.frame.index) : undefined;
    if (!place || !b || start === undefined) return Infinity;
    const column = place.range ? (columnOfTarget(place.range, this.#g()) ?? 0) : 0;
    return Math.abs(start + column - this.#restColumn(b));
  }

  isAtEnd(): boolean {
    const b = this.#bounds();
    return !!b && b.atBookEnd && this.#restColumn(b) >= b.max;
  }

  getLocator(): Locator {
    const frames = this.#frames;
    if (!frames || !this.#style || this.#base < 0) return { ...EMPTY };
    return this.#locatorAt(this.#anchor());
  }

  /** A page that is still sliding in is reported once it stands. */
  settle(): void {
    this.#endWheel();
    this.#endHold();
    this.#motion.finish();
  }

  getAnchorCfi(): string | null {
    if (!this.#frames || !this.#style || this.#base < 0) return null;
    return anchorCfi(this.#anchor(), this.#opts.locatorBridge);
  }

  #locatorAt(a: Anchor): Locator {
    const frames = this.#frames!;
    const lost = this.#lost;
    if (lost?.index === a.index && frames.isPlaceholder(a.index)) return { ...lost.locator };
    return locatorOf(frames, a, this.#sizes, this.#opts.locatorBridge, this.isAtEnd());
  }

  /**
   * Key press: one page now. True when the view then follows the held key (filmstrip with motion);
   * paged + 1 and reduced motion turn one page per call (the caller repeats it while held).
   */
  holdStart(direction: 1 | -1): boolean {
    if (!this.#frames) return false;
    if (!this.#filmstrip || this.#reduced()) {
      this.page(direction);
      return false;
    }
    this.#endWheel();
    this.#endHold();
    this.#hold = { dir: direction, source: 'key' };
    this.#step(direction);
    return true;
  }

  /** Continuous travel of a held key (filmstrip). False once the book edge is reached. */
  holdMove(px: number): boolean {
    const h = this.#hold;
    if (h?.source !== 'key') return false;
    if (Number.isFinite(px) && Math.sign(px) === h.dir) this.#drive(px);
    return !this.#bounds() || this.canPage(h.dir);
  }

  /** The held key was released (or motion stopped: edge, focus loss): settle on a page. */
  holdEnd(): void {
    if (this.#hold?.source === 'key') this.#endHold();
  }

  canPage(dir: 1 | -1): boolean {
    const b = this.#bounds();
    if (!b) return !!this.#frames && this.#next !== null; // between sections: wait
    const rest = this.#restColumn(b);
    return dir > 0 ? !(b.atBookEnd && rest >= b.max) : !(b.atBookStart && rest <= b.min);
  }

  /** Next/previous page (PgDn/PgUp/Space/arrows left-right, clicks, auto-scroll). Animated. */
  page(dir: 1 | -1): void {
    if (this.#hold) this.#endHold();
    this.#step(dir);
  }

  /** Coalesced to one relayout per frame; the sticky anchor keeps a resize burst drift-free. */
  resize(): void {
    if (this.#resizeRaf || !this.#frames) return;
    this.#resizeRaf = requestAnimationFrame(() => {
      this.#resizeRaf = 0;
      const root = this.#frames?.root;
      if (!root) return;
      const w = root.clientWidth;
      const h = root.clientHeight;
      if (w === this.#lastSize.w && h === this.#lastSize.h) return;
      this.#lastSize = { w, h };
      this.#relayout(null);
      window.clearTimeout(this.#resizeEnd);
      this.#resizeEnd = window.setTimeout(() => this.#emitRelocate('resize'), 200);
    });
  }

  on<K extends RendererEventName>(ev: K, cb: (e: RendererEventMap[K]) => void): () => void {
    return this.#events.on(ev, cb);
  }

  destroy(): void {
    this.#next = null;
    this.#motion.stop();
    this.#hold = null;
    cancelAnimationFrame(this.#resizeRaf);
    window.clearTimeout(this.#resizeEnd);
    window.clearTimeout(this.#wheelEnd);
    this.#ro?.disconnect();
    for (const off of this.#off) off();
    this.#off = [];
    this.#frames?.destroy();
    this.#frames = null;
    this.#base = -1;
    this.#sticky = null;
    this.#viewAnchor = null;
    this.#lost = null;
    this.#hints = null;
    this.#events.clear();
    this.#book = null;
  }

  // ───────────── PagedRenderer extras (reader session, key router) ─────────────

  get scrollElement(): HTMLElement | null {
    return this.#frames?.root ?? null;
  }
  getViewportHeight(): number {
    return this.#frames?.root.clientHeight ?? 0;
  }
  getLineHeight(): number {
    return this.#style?.lineHeightPx ?? 0;
  }
  get sectionCount(): number {
    return this.#book?.sections.length ?? 0;
  }
  getSectionIndex(): number {
    return Math.max(0, this.#section);
  }
  /** Home/End: first/last page(s) of the section; Ctrl+Home/End: of the first/last section. */
  goToSectionEdge(index: number, edge: 'start' | 'end', signal?: AbortSignal): Promise<void> {
    return this.#goToEdge(index, edge, 'goto', signal);
  }
  async #goToEdge(index: number, edge: 'start' | 'end', reason: RelocateReason, signal?: AbortSignal): Promise<void> {
    const n = this.sectionCount;
    if (n === 0) return;
    const i = clamp(Math.floor(index), 0, n - 1);
    await this.#navigate(
      i,
      (f) => {
        const columns = this.#frames?.columns(f.index) ?? 1;
        const last = columns - this.#cols();
        return edge === 'start' || last < 0 ? this.#startOf(f) : { column: last, range: null };
      },
      reason,
      signal,
    );
  }
  /**
   * The start of a section. One that is shorter than the view sits on the right at the end of the
   * book, and it is still the position asked for, not the end of the section on the left.
   */
  #startOf(f: SectionFrame): { column: number; range: Range | null } {
    const short = (this.#frames?.columns(f.index) ?? 1) < this.#cols() && !this.#frames?.isPlaceholder(f.index);
    return { column: 0, range: short ? firstOf(f, null) : null };
  }
  /**
   * The end of a chapter: its last page, on the right of a spread. `end` is where the next one
   * starts, null at the end of the book. A chapter that fits the view is shown from its start.
   */
  async goToChapterEnd(start: ChapterEdge, end: ChapterEdge | null, signal?: AbortSignal): Promise<void> {
    const index = endSection(end, this.sectionCount);
    if (index < 0 || index >= this.sectionCount) return;
    await this.#navigate(index, (f) => {
      const columnOf = (at: Range | Element): number => columnOfTarget(at, this.#g()) ?? 0;
      const next = end && edgeTarget(this.#book, end, f);
      const last = next ? Math.max(0, ...lastBefore(f, next).map(columnOf)) : (this.#frames?.columns(f.index) ?? 1) - 1;
      const column = Math.max(0, last - this.#cols() + 1);
      if (start.index !== index) return { column, range: null };
      const own = edgeTarget(this.#book, start, f);
      const first = own ? columnOf(own) : 0;
      return column > first ? { column, range: null } : { column: first, range: firstOf(f, own) };
    }, 'goto', signal);
  }
  /** Pages per view actually shown: the request, or 1 below layout.minSpreadWidthPx. */
  getEffectivePagesPerView(): 1 | 2 {
    return this.#frames?.geometry.cols ?? this.#shownPages;
  }
  /** layout.minSpreadWidthPx changed: relayout now if the effective page count changes. */
  setMinSpreadWidth(px: number): void {
    if (!Number.isFinite(px) || px === this.#minSpread) return;
    this.#minSpread = px;
    const frames = this.#frames;
    if (frames && effectivePages(this.#requested, frames.root.clientWidth, px) !== frames.geometry.cols) {
      this.#relayout('resize');
    }
  }
  /** chrome.pinned changed: the pages are laid out once with the other room, around the same place. */
  setBarsKept(kept: boolean): void {
    if (kept === this.#barsKept) return;
    this.#barsKept = kept;
    this.#relayout('style');
  }
  debugStats(): PaginatorDebugStats | null {
    const f = this.#frames;
    const b = this.#bounds();
    if (!f || !b) return null;
    const rest = locateColumn(b.block, this.#restColumn(b));
    return {
      mounted: f.mountedIndices(),
      geometry: { ...f.geometry },
      index: rest.index,
      column: rest.column,
      columns: f.columns(rest.index),
      sticky: this.#stickyShown(b) !== null,
      moving: this.#motion.active,
    };
  }

  // ───────────── Internals ─────────────

  #g = (): PagedGeometry => this.#frames!.geometry;
  #cols = (): 1 | 2 => this.#frames?.geometry.cols ?? 1;
  #pitch = (): number => Math.max(1, this.#frames?.geometry.pitch ?? 1);
  #reduced = (): boolean => (this.#opts.reducedMotion ?? prefersReducedMotion)();

  #bounds(): (StripBounds & { block: StripBlock }) | null {
    const frames = this.#frames;
    if (!frames || this.#base < 0 || !frames.frameAt(this.#base)) return null;
    const block = frames.block(this.#base);
    return { ...stripBounds(block, this.sectionCount, frames.geometry.cols), block };
  }

  /** Base-relative column of the left page the view rests on, or is moving to. */
  #restColumn(b: StripBounds): number {
    return clamp(Math.round(this.#motion.target / this.#pitch()), b.min, b.max);
  }

  /** The section to show next is being loaded: no page turns until it is there. */
  #busy = (): boolean => !!this.#next && this.#next.kind !== 'again' && !this.#next.signal?.aborted;
  get loading(): boolean {
    return this.#busy() && this.#next!.kind === 'jump';
  }

  /** One page in `dir` from the current target; across a section not loaded yet: navigate. */
  #step(dir: 1 | -1): void {
    const frames = this.#frames;
    if (!frames || this.#busy()) return;
    let b = this.#bounds();
    if (!b) return;
    this.#next = null; // a retry goes on loading behind its page
    const from = this.#restColumn(b);
    if (dir > 0 && from + 1 > b.max && frames.remeasure(b.block.last)) b = this.#bounds()!; // late reflow
    const to = from + dir;
    this.#sticky = null;
    this.#lost = null;
    if (to > b.max) {
      if (!b.atBookEnd) void this.#navigate(b.block.last + 1, () => ({ column: 0, range: null }), 'scroll');
      else this.#events.emit('pastEnd', null);
      return;
    }
    if (to < b.min) {
      if (!b.atBookStart) {
        void this.#navigate(b.block.first - 1, (f) => ({ column: frames.columns(f.index) - 1, range: null }), 'scroll');
      }
      return;
    }
    this.#motion.to(to * this.#pitch(), this.#reduced(), this.#pitch());
  }

  /** Continuous travel inside a hold (filmstrip): move the target, clamped to the loaded strip. */
  #drive(px: number): void {
    const b = this.#bounds();
    if (!b || this.#reduced()) return;
    const p = this.#pitch();
    this.#motion.to(clamp(this.#motion.target + px, b.min * p, b.max * p), false, p);
  }

  /**
   * End a hold: settle on the nearest page boundary, but never behind what is already on screen
   * (no bounce back against the direction of travel). The hold's first page was already taken.
   */
  #endHold(): void {
    const h = this.#hold;
    if (!h) return;
    this.#hold = null;
    const b = this.#bounds();
    if (!b) return;
    const p = this.#pitch();
    const seen = this.#motion.x / p;
    let col = this.#restColumn(b);
    col = h.dir > 0 ? Math.max(col, Math.ceil(seen - 1e-6)) : Math.min(col, Math.floor(seen + 1e-6));
    this.#motion.to(clamp(col, b.min, b.max) * p, this.#reduced(), p);
  }

  /**
   * Page counts are about to change: end a running slide on its page, or the target would count
   * the new pages. A held key goes on from there.
   */
  #comeToRest(): void {
    const hold = this.#hold;
    this.#endHold();
    this.#motion.finish();
    this.#hold = hold;
  }

  /** Every position change (animation frame or jump): rebase on the left page's section, place. */
  #apply(x: number): void {
    const frames = this.#frames;
    if (!frames || this.#base < 0 || !frames.frameAt(this.#base)) return;
    const p = this.#pitch();
    const block = frames.block(this.#base);
    const left = locateColumn(block, Math.floor(x / p + 1e-6));
    if (left.index !== this.#base) {
      this.#motion.shift(-(block.starts.get(left.index) ?? 0) * p);
      this.#base = left.index;
      x = this.#motion.x;
      this.#sectionChanged();
    }
    frames.place(this.#base, x);
  }

  /** The view came to rest on its target (step done, hold settled). */
  #settled(): void {
    if (this.#hold || !this.#frames) return;
    this.#reconcile();
    this.#keepInBounds();
    const hint = this.#hints?.shown ?? 0;
    if (hint !== 0 && !this.canPage(hint)) this.#hints?.show(0); // the book ends here
    this.#emitRelocate('scroll');
  }

  #sectionChanged(): void {
    if (this.#base !== this.#section && this.#base >= 0) {
      this.#section = this.#base;
      this.#events.emit('section', { index: this.#base });
    }
    this.#reconcile();
  }

  /** Keep the sections the view shows (at its target) plus one neighbour on each side mounted. */
  #reconcile(): void {
    const frames = this.#frames;
    const b = this.#bounds();
    if (!frames || !b) return;
    const shown = visibleSections(b.block, this.#restColumn(b), frames.geometry.cols);
    const lo = Math.min(this.#base, ...shown) - 1;
    const hi = Math.max(this.#base, ...shown) + 1;
    const keep: number[] = [];
    for (let i = lo; i <= hi; i++) keep.push(i);
    frames.reconcile(keep, this.#pins.pinned);
  }

  #live(s: { index: number; range: Range } | null): { index: number; range: Range } | null {
    const f = s ? this.#frames?.frameAt(s.index) : null;
    return s && f?.doc && s.range.startContainer.ownerDocument === f.doc ? s : null;
  }

  /** The sticky target while it is on one of the pages of the view (of any section); else null. */
  #stickyShown(b: StripBounds & { block: StripBlock }): { index: number; range: Range; column: number } | null {
    const s = this.#live(this.#sticky);
    const start = s ? b.block.starts.get(s.index) : undefined;
    if (!s || start === undefined) return null;
    const column = columnOfTarget(s.range, this.#g());
    if (column === null) return null;
    const offset = start + column - this.#restColumn(b);
    return offset >= 0 && offset < this.#cols() ? { ...s, column } : null;
  }

  /** Locator source: the sticky target, else the first visible character of the left page. */
  #anchor(): Anchor {
    const frames = this.#frames!;
    const style = this.#style!;
    const b = this.#bounds();
    if (!b) return { index: Math.max(0, this.#base), range: null, viewportY: 0, fraction: 0 };
    const sticky = this.#stickyShown(b);
    const { index, column } = sticky ?? locateColumn(b.block, this.#restColumn(b));
    const fraction = column / Math.max(1, frames.columns(index));
    if (sticky) return { index, range: sticky.range, viewportY: 0, fraction };
    const f = frames.frameAt(index);
    const text = f?.text();
    // The text of a placeholder is not the book's: no character, only the section.
    if (!f?.doc || !text || frames.isPlaceholder(index)) return { index, range: null, viewportY: 0, fraction };
    const range = firstVisibleInColumn(f.doc, text, column, frames.geometry, style.lineHeightPx, style.fontSizePx);
    return { index, range, viewportY: 0, fraction };
  }

  /** Style, viewport or page-count change: capture, relayout, show the page holding the anchor. */
  #relayout(reason: RelocateReason | null): void {
    const frames = this.#frames;
    const style = this.#style;
    if (!frames || !style) return;
    const a = this.#bounds() ? this.#anchor() : null;
    // A held key / wheel stream survives a resize (F11, maximize while holding): it continues
    // from the relaid-out page. A running slide is finished: the view lands on its target page.
    const hold = this.#hold;
    this.#hold = null;
    this.#motion.stop();
    frames.applyStyle(style, style.pageGapPx);
    const cols = frames.geometry.cols;
    if (cols !== this.#shownPages) {
      this.#shownPages = cols;
      this.#events.emit('spread', { pagesPerView: cols, requested: this.#requested });
    }
    if (!a || !frames.frameAt(a.index)) return;
    const live = this.#live(a.range ? { index: a.index, range: a.range } : null);
    const column = live
      ? (columnOfTarget(live.range, frames.geometry) ?? 0)
      : Math.round(a.fraction * frames.columns(a.index));
    this.#sticky = live;
    this.#viewAnchor = live;
    this.#place(a.index, column);
    this.#hold = hold;
    this.#events.emit('layout', null);
    if (reason) this.#emitRelocate(reason);
  }

  /** Instant placement: left page = `column` of ready section `index` (clamped at the book end). */
  #place(index: number, column: number): void {
    this.#hold = null;
    this.#base = index;
    const b = this.#bounds();
    if (!b) return;
    // A target after the last inked page (an empty anchor at the end) is on that page.
    column = Math.min(column, this.#frames!.columns(index) - 1);
    this.#motion.jump(clamp(column, b.min, b.max) * this.#pitch());
    this.#sectionChanged();
  }

  /**
   * Sections that arrive later can move the edge of the book under a resting view (a last chapter
   * of one page belongs on the right): show the page the bounds allow, so that the screen, the
   * saved position and the next step agree.
   */
  #keepInBounds(): void {
    if (this.#hold || this.#dragging || this.#motion.active || this.#busy()) return;
    const b = this.#bounds();
    if (!b) return;
    const rest = this.#restColumn(b);
    if (Math.round(this.#motion.target / this.#pitch()) === rest) return;
    const at = locateColumn(b.block, rest);
    this.#place(at.index, at.column);
    this.#emitRelocate('resize');
  }

  #emitRelocate(reason: RelocateReason): void {
    const frames = this.#frames;
    if (!frames || !this.#style || this.#base < 0) return;
    const a = this.#anchor();
    this.#viewAnchor = a.range ? { index: a.index, range: a.range } : null;
    const locator = this.#locatorAt(a);
    const key = `${locator.sectionIndex}:${locator.charOffset}:${this.#base}:${Math.round(this.#motion.target)}`;
    // A step that did not move (book edge) or a resize that kept the page is not a new position.
    if ((reason === 'resize' || reason === 'scroll') && key === this.#lastKey) return;
    this.#lastKey = key;
    this.#events.emit('relocate', { locator, reason });
  }

  /** A mounted section re-paginated after load: keep the reported position in view. */
  #onReflow(f: SectionFrame): void {
    const frames = this.#frames;
    const b = this.#bounds();
    if (!frames || !b || this.#hold || this.#dragging || this.#motion.active) return;
    const rest = locateColumn(b.block, this.#restColumn(b));
    if (f.index !== rest.index) return this.#keepInBounds();
    const v = this.#live(this.#sticky) ?? this.#live(this.#viewAnchor);
    const column = v && v.index === f.index ? columnOfTarget(v.range, frames.geometry) : null;
    if (column !== null && column !== rest.column) this.#place(f.index, column);
  }

  async #goToLocator(loc: Locator, reason: RelocateReason, signal?: AbortSignal): Promise<boolean> {
    if (isBookEnd(loc) && this.sectionCount > 0) {
      await this.#goToEdge(this.sectionCount - 1, 'end', reason, signal);
      return true;
    }
    for (const attempt of locatorAttempts(loc, this.#sizes, this.#opts.locatorBridge)) {
      const a = attempt();
      if (!a || !(a[0] >= 0 && a[0] < this.sectionCount)) continue;
      const place = a[1];
      const r = await this.#navigate(
        a[0],
        (f) => {
          if (this.#frames?.isPlaceholder(f.index)) {
            this.#lost = { index: f.index, locator: loc };
            return { column: 0, range: null };
          }
          const p = place(f, 0);
          if (!p) return null;
          return { column: p.range ? (columnOfTarget(p.range, this.#g()) ?? 0) : 0, range: p.range };
        },
        reason,
        signal,
      );
      if (r !== false) return true; // done, or called off
    }
    return false;
  }

  /**
   * Mount `index` (pinned meanwhile), then show the picked page instantly. 'stale' = called off
   * (`signal`), or something newer is loading.
   * A step across an unloaded section boundary ('scroll') keeps a held key going from the new page.
   * Every other navigation tries a section that could not be shown again.
   */
  async #navigate(index: number, pick: ColumnPick, reason: RelocateReason, signal?: AbortSignal): Promise<boolean | 'stale'> {
    const frames = this.#frames;
    if (!frames) return false;
    if (signal?.aborted) return 'stale';
    const kind = reason === 'scroll' ? 'turn' : frames.isPlaceholder(index) ? 'again' : 'jump';
    const mine: Next = (this.#next = { kind, signal });
    const stale = () => this.#next !== mine || !!signal?.aborted;
    this.#pins.pin(index, 1);
    try {
      const f = await frames.ensureMounted(index, reason !== 'scroll');
      if (f && !stale()) await this.#pageBeside(index);
      if (stale()) return 'stale';
      if (!f) return false;
      const p = pick(f);
      if (!p) return false;
      this.#sticky = p.range ? { index, range: p.range } : null;
      const hold = reason === 'scroll' && this.#hold?.source === 'key' ? this.#hold : null;
      this.#place(index, p.column);
      this.#hold = hold;
      if (!hold) this.#emitRelocate(reason);
      return true;
    } finally {
      if (this.#next === mine) this.#next = null;
      this.#pins.pin(index, -1);
    }
  }

  /**
   * Two pages: a last section of one page is shown on the right, so its place depends on the one
   * before it. If that takes long, the view is placed now and corrected later (#keepInBounds).
   */
  async #pageBeside(index: number): Promise<void> {
    const frames = this.#frames;
    if (!frames || this.#cols() === 1 || index === 0 || index !== this.sectionCount - 1) return;
    if (frames.columns(index) > 1 || frames.frameAt(index - 1)) return;
    this.#pins.pin(index - 1, 1);
    let timer = 0;
    try {
      await Promise.race([
        frames.ensureMounted(index - 1),
        new Promise((done) => (timer = window.setTimeout(done, NEIGHBOUR_WAIT_MS))),
      ]);
    } finally {
      window.clearTimeout(timer);
      this.#pins.pin(index - 1, -1);
    }
  }

  /**
   * Paged + 1 (and reduced motion): one page per wheel notch or touchpad gesture (WheelPager).
   * Filmstrip: a mouse-wheel notch (isWheelNotch) is one page step, so notches at a normal cadence
   * are a page each (rapid ones: lag cap, no queue). A streaming
   * gesture (touchpad, fast-spun wheel) moves the strip continuously with the travel (its first
   * event, or its first 40 px, take one page); 160 ms of quiet settles it on a page boundary.
   */
  wheel = (e: WheelEvent): void => this.#onWheel(e);
  #onWheel(e: WheelEvent): void {
    const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    const now = eventTime(e);
    const gap = now - this.#lastWheel;
    this.#lastWheel = now;
    if (!this.#filmstrip || this.#reduced()) {
      const dir = this.#wheel.feed(d, e.deltaMode, now);
      if (dir !== 0) this.page(dir);
      return;
    }
    if (this.#hold?.source === 'key') return;
    const px = e.deltaMode === 1 ? d * 16 : e.deltaMode === 2 ? d * this.getViewportHeight() : d;
    const dir = Math.sign(px) as -1 | 0 | 1;
    if (dir === 0) return;
    if (this.#hold && this.#hold.dir !== dir) this.#endWheel(); // reversed: settle, start over
    this.#armWheelEnd();
    if (isWheelNotch(px, e.deltaMode, gap)) {
      this.#wheelSum = 0;
      this.#hold = { dir, source: 'wheel' };
      this.#step(dir);
      return;
    }
    if (this.#hold) {
      this.#drive(px);
      return;
    }
    if (Math.sign(this.#wheelSum) !== dir) this.#wheelSum = 0;
    this.#wheelSum += px;
    if (Math.abs(this.#wheelSum) < WHEEL_START_PX) return;
    this.#wheelSum = 0;
    this.#endHold();
    this.#hold = { dir, source: 'wheel' };
    this.#step(dir);
  }

  #armWheelEnd(): void {
    window.clearTimeout(this.#wheelEnd);
    this.#wheelEnd = window.setTimeout(() => this.#endWheel(), WHEEL_QUIET_MS);
  }

  #endWheel(): void {
    window.clearTimeout(this.#wheelEnd);
    this.#wheelSum = 0;
    if (this.#hold?.source === 'wheel') this.#endHold();
  }

  /** Page turn of a click or tap at `clientX` (LM-03): margins for a mouse, thirds for a finger. */
  #zoneAt(clientX: number, touch: boolean, onWord: () => boolean): -1 | 0 | 1 {
    const frames = this.#frames;
    if (!frames) return 0;
    const box = frames.root.getBoundingClientRect();
    if (touch) return tapZone(clientX, box.left, box.width);
    const { dir, onText } = marginZone(clientX - box.left, box.width, frames.geometry);
    return dir !== 0 && onText && onWord() ? 0 : dir;
  }

  /** The chevron shows exactly where a click would turn the page. */
  #hover(clientX: number, onWord: () => boolean): void {
    const frames = this.#frames;
    if (!frames) return;
    const dir = this.#zoneAt(clientX, false, onWord);
    if (dir === 0 || !this.canPage(dir)) return this.#hints?.show(0);
    const { frameLeft, frameW } = frames.geometry;
    this.#hints?.show(dir, dir < 0 ? frameLeft : frames.root.clientWidth - frameLeft - frameW);
  }

  #dragStart(): boolean {
    if (!this.#bounds() || this.#busy()) return false;
    this.#endWheel();
    if (this.#hold) this.#endHold();
    this.#motion.finish();
    this.#dragging = true;
    return true;
  }

  /** The page follows the finger; past a page that is not there it only gives a little. */
  #drag(dx: number): void {
    const b = this.#bounds();
    if (!b || this.#motion.active) return; // a key turned the page meanwhile
    const p = this.#pitch();
    const x = this.#motion.target - clamp(dx, -p, p);
    const inside = clamp(x, b.min * p, b.max * p);
    this.#motion.drag(inside + (x - inside) * 0.2);
  }

  #dragEnd(dx: number, velocity: number): void {
    this.#dragging = false;
    const dir = swipeTurn(dx, velocity, this.#pitch());
    if (dir !== 0) this.page(dir);
    if (this.#bounds() && !this.#motion.active) this.#motion.to(this.#motion.target, this.#reduced(), this.#pitch());
  }

  /** "Try again" on a placeholder page. */
  #retry(index: number): void {
    const frames = this.#frames;
    const b = this.#bounds();
    if (!frames || !b) return;
    frames.root.parentElement?.focus({ preventScroll: true }); // the button goes away
    const lost = this.#lost;
    if (lost?.index === index) this.#events.emit('retry', lost.locator);
    // On the right of two pages: load it in place, the view stays where it is.
    else if (index !== locateColumn(b.block, this.#restColumn(b)).index) void frames.ensureMounted(index, true);
    else {
      // Turned to page by page: its start, which at the end of the book reads as the end itself.
      const here = this.getLocator();
      this.#events.emit('retry', { ...here, charOffset: 0, progress: beforeEnd(here.progress) });
    }
  }
}
