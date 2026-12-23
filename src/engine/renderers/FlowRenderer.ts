import { locatorRange, locatorViewportRect } from './locatorRect';
/**
 * FlowRenderer (PRD FR-LM-1, §10.4 step 4; ADR-001): scroll flow, one page.
 * All sections stacked in one vertical scroll container as auto-height sandboxed iframes, with at most
 * 5 mounted at a time (more only while more are on screen); the rest are spacers of measured or
 * estimated height. One centred text column at any width. Framework-agnostic: ReaderView mounts it
 * into any element with a definite height.
 */
import type { Locator } from '@contract/types';
import type { BookSource } from '../book/BookSource';
import type { CompiledStyle } from '../style/types';
import { ScrollAnimation } from '../input/scrollAnimation';
import { ScrollPosition } from './flow/scrollPosition';
import { forwardCtrlWheel, forwardKey } from './flow/eventForward';
import {
  captureAnchor,
  END_TOLERANCE_PX,
  isBookEnd,
  hrefPlacement,
  locatorAttempts,
  anchorCfi,
  locatorOf,
  restoreTarget,
  textAnchorOf,
  type Anchor,
  type LocatorBridge,
  type Placement,
} from './flow/flowAnchor';
import { READER_BARS_PX, startInset } from './bars';
import { CHAPTER_END_PX, clamp, pageStep, ScrollVelocity } from './flow/flowMath';
import { FlowSlots, type AnchorStats } from './flow/flowSlots';
import type { SectionFrame } from './flow/sectionFrame';
import { positionBox, rangeTop, targetTop } from './flow/sectionText';
import { mountBudget, selectWindow } from './flow/slotWindow';
import { edgeTarget, endSection, firstOf, lastBefore, type ChapterEdge } from './chapterEdge';
import type {
  GoToTarget,
  RelocateReason,
  Renderer,
  RendererEventMap,
  RendererEventName,
} from './Renderer';

export type { LocatorBridge } from './flow/flowAnchor';
export { isForwardedEvent } from './flow/eventForward';

export interface FlowRendererOptions {
  /** scroll.pageOverlapLines (LM-06). Default 2. */
  pageOverlapLines?: number;
  /** The reader's bars lie over the text for as long as it is read (pinned, a panel open). Default never. */
  barsStay?: () => boolean;
  /** Max mounted sections (LM-01). Default 5. */
  maxMounted?: number;
  /** CFI / TXT global offsets (locator.ts, M1.5b). Without it, cfi and globalCharOffset are null. */
  locatorBridge?: LocatorBridge;
  /** Where key/Ctrl+wheel events from section iframes are re-dispatched (bubbling). Default: mount element. */
  keyTarget?: EventTarget;
  /** Quiet time after the last scroll before `relocate` fires. Default 150 ms. */
  settleMs?: number;
  /** Native CSS scroll anchoring in addition to manual correction. Default false (scroll audit). */
  nativeAnchoring?: boolean;
}

type Opts = Required<Omit<FlowRendererOptions, 'locatorBridge' | 'keyTarget'>> &
  FlowRendererOptions;
type Listeners = { [K in RendererEventName]: Set<(e: RendererEventMap[K]) => void> };

/** Longest stretch of unbroken scrolling without a `relocate`. */
const MAX_UNREPORTED_MS = 1000;
/** Above this speed (viewports per second) the mount radius grows from 1 to 2. */
const FAST_VIEWPORTS_PER_SEC = 3;

/** The reading position, valid while the view stays at `top`: only the reader moves it. */
interface Held {
  anchor: Anchor;
  /** scrollTop as last set or corrected by the renderer itself. */
  top: number;
  /** The saved position in a section that cannot be displayed. */
  locator?: Locator;
}

/** Same scroll position (read back from the DOM, so equal but for float noise). */
const at = (a: number, b: number): boolean => Math.abs(a - b) < 0.1;

export class FlowRenderer implements Renderer {
  #opts: Opts;
  #book: BookSource | null = null;
  #style: CompiledStyle | null = null;
  #slots: FlowSlots | null = null;
  #ls: Listeners = { relocate: new Set(), section: new Set(), load: new Set(), spread: new Set(), layout: new Set(), pastEnd: new Set(), retry: new Set() };
  #pinned = new Set<number>();
  #pinCount = new Map<number, number>();
  #velocity = new ScrollVelocity();
  #raf = 0;
  #resizeRaf = 0;
  #settleTimer = 0;
  /** When the movement not reported yet began; 0 = at rest. */
  #movingSince = 0;
  #resizeEnd = 0;
  #position = new ScrollPosition();
  #motion = new ScrollAnimation(this);
  #section = -1;
  #lastKey = '';
  /** Whether the view was at the end of the book when it was last reported; null before that. */
  #lastEnd: boolean | null = null;
  #settlePending = false;
  #held: Held | null = null;
  /** The anchor that was last reported: the view was moved since if it is another one now (#anchor). */
  #reported: Anchor | null = null;
  #budget = 0;
  #lastSize = { w: 0, h: 0 };
  #ro: ResizeObserver | null = null;
  #sizes: number[] = [];
  /** Continuous target: scrolled by pixels (input/smoothScroller.ts). */
  readonly kind = 'continuous' as const;

  constructor(options: FlowRendererOptions = {}) {
    this.#opts = {
      pageOverlapLines: 2,
      barsStay: () => false,
      maxMounted: 5,
      settleMs: 150,
      nativeAnchoring: false,
      ...options,
    };
  }

  // ───────────── Renderer ─────────────

  async mount(el: HTMLElement, book: BookSource, css: CompiledStyle, start?: Locator): Promise<void> {
    if (this.#slots) throw new Error('FlowRenderer already mounted');
    this.#book = book;
    this.#style = css;
    this.#sizes = book.sections.map((s) => Math.max(0, s.size || 0));
    const target = (): EventTarget => this.#opts.keyTarget ?? el;
    const slots = new FlowSlots(el, book, css, {
      frame: {
        onKey: (e) => forwardKey(e, target()),
        onWheel: (e) => forwardCtrlWheel(e, target()),
        onPress: (f) => slots.clearSelections(f),
      },
      onSectionReady: (f) => this.#onSectionReady(f),
      onLayoutChanged: () => {
        this.#scheduleUpdate();
        this.#checkEnd();
        this.#emit('layout', null);
      },
      onAnchored: (from, to) => {
        if (this.#held && at(from, this.#held.top)) this.#held.top = to;
      },
      onRetry: (i) => this.#retry(i),
      nativeAnchoring: this.#opts.nativeAnchoring,
    });
    this.#slots = slots;
    slots.scroller.addEventListener('scroll', this.#onScroll, { passive: true });
    slots.scroller.addEventListener('wheel', this.cancelScrollAnimation, { passive: true });
    slots.scroller.addEventListener('pointerdown', this.#onPointerDown, { passive: true });
    this.#lastSize = { w: slots.scroller.clientWidth, h: slots.scroller.clientHeight };
    this.#ro = new ResizeObserver(() => this.resize());
    this.#ro.observe(slots.scroller);
    if (!(start && (await this.#goToLocator(start, 'mount')))) {
      await this.#navigate(0, () => ({ y: 0, range: null }), 'mount');
    }
  }

  async setStyle(css: CompiledStyle): Promise<void> {
    this.cancelScrollAnimation();
    this.#style = css;
    const slots = this.#slots;
    if (!slots) return;
    const a = this.#anchor(slots, css);
    slots.applyStyle(css);
    this.#restore(a);
    this.#emitRelocate('style');
  }

  async goTo(target: GoToTarget, signal?: AbortSignal): Promise<void> {
    if (!('href' in target)) {
      await this.#goToLocator(target, 'goto', signal);
      return;
    }
    const r = this.#book?.resolveHref(target.href);
    if (!r || r.index < 0 || r.index >= this.sectionCount) {
      console.warn(`[FlowRenderer] unresolved href ${target.href}`);
      return;
    }
    await this.#navigate(r.index, hrefPlacement(r), 'goto', undefined, signal);
  }

  getLocatorRect(locator: Locator) {
    const slots = this.#slots;
    return locatorViewportRect(
      locator,
      (i) => slots?.frameAt(i) ?? null,
      slots?.scroller ?? null,
      this.#opts.locatorBridge,
    );
  }
  pagesAway(locator: Locator): number {
    const slots = this.#slots;
    const place = slots && locatorRange(locator, (i) => slots.frameAt(i), this.#opts.locatorBridge);
    if (!place) return Infinity;
    const y = slots.layout.contentTop(place.frame.index) + ((place.range && rangeTop(place.range)) ?? 0);
    return Math.abs(y - slots.scroller.scrollTop) / this.#screen();
  }
  isAtEnd(): boolean {
    const top = this.getScrollTop();
    return top >= this.#endTop() - END_TOLERANCE_PX && this.#estimatedBelow(top) < 0;
  }

  getLocator(): Locator {
    const slots = this.#slots;
    const style = this.#style;
    if (!slots || !style) {
      return {
        sectionIndex: 0,
        cfi: null,
        charOffset: 0,
        globalCharOffset: null,
        progress: 0,
        snippet: '',
      };
    }
    return this.#locator(slots, this.#anchor(slots, style));
  }
  settle(): void {
    if (!this.#movingSince) return;
    window.clearTimeout(this.#settleTimer);
    this.#onSettle();
  }
  getAnchorCfi(): string | null {
    return this.#slots && this.#style && anchorCfi(this.#anchor(this.#slots, this.#style), this.#opts.locatorBridge);
  }

  /** Immediate scroll; sub-pixel remainders are accumulated so slow auto-scroll still moves. */
  scrollBy(px: number): void {
    const sc = this.#slots?.scroller;
    if (!sc || !Number.isFinite(px)) return;
    this.#position.by(sc, px, undefined, this.getMaxScroll());
  }

  /** One screen, for everything that moves or counts by screens: what can be read between the bars. */
  #screen(): number {
    const seen = this.getViewportHeight() - (this.#opts.barsStay() ? READER_BARS_PX : 0);
    return pageStep(seen, this.getLineHeight(), this.#opts.pageOverlapLines);
  }

  canPage(dir: 1 | -1): boolean {
    return dir > 0 ? !this.isAtEnd() : this.getScrollTop() > 0;
  }
  /** PgDn/PgUp/Space (LM-06): one screen, 200ms ease-out. */
  page(dir: 1 | -1): void {
    const sc = this.#slots?.scroller;
    if (!sc) return;
    if (dir > 0 && this.isAtEnd()) return this.#emit('pastEnd', null);
    const fromRest = !this.#motion.active;
    const base = fromRest ? sc.scrollTop : this.#motion.destination;
    this.#motion.to(base + dir * this.#screen(), this.#reducedMotion());
    // Start moving on the key press itself, so the first painted frame already shows motion.
    if (fromRest) this.#motion.lead();
  }

  cancelScrollAnimation = (): void => {
    this.#motion.stop();
  };

  #reducedMotion(): boolean {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  #onPointerDown = (e: PointerEvent): void => {
    this.cancelScrollAnimation();
    // A press beside the text clears a selection, as in any document; one on the scrollbar does not.
    const sc = this.#slots?.scroller;
    if (sc && e.button === 0 && e.clientX < sc.getBoundingClientRect().left + sc.clientWidth)
      this.#slots?.clearSelections();
  };

  /** Coalesced to one relayout per frame. */
  resize(): void {
    if (this.#resizeRaf || !this.#slots) return;
    this.#resizeRaf = requestAnimationFrame(() => {
      this.#resizeRaf = 0;
      const slots = this.#slots;
      const style = this.#style;
      if (!slots || !style) return;
      const w = slots.scroller.clientWidth;
      const h = slots.scroller.clientHeight;
      if (w === this.#lastSize.w && h === this.#lastSize.h) return;
      this.cancelScrollAnimation();
      this.#lastSize = { w, h };
      // A taller window at the end of the book has already made the browser scroll up.
      const st = slots.scroller.scrollTop;
      const max = slots.scroller.scrollHeight - h;
      if (this.#held && this.#held.top > st && st >= max - END_TOLERANCE_PX) this.#held.top = st;
      const a = this.#anchor(slots, style);
      slots.applyStyle(style);
      this.#restore(a);
      window.clearTimeout(this.#resizeEnd);
      this.#resizeEnd = window.setTimeout(() => {
        this.#emitRelocate('resize');
      }, 200);
    });
  }

  on<K extends RendererEventName>(ev: K, cb: (e: RendererEventMap[K]) => void): () => void {
    const set = this.#ls[ev] as Set<(e: RendererEventMap[K]) => void>;
    set.add(cb);
    return () => set.delete(cb);
  }

  destroy(): void {
    this.cancelScrollAnimation();
    cancelAnimationFrame(this.#raf);
    cancelAnimationFrame(this.#resizeRaf);
    window.clearTimeout(this.#settleTimer);
    window.clearTimeout(this.#resizeEnd);
    this.#ro?.disconnect();
    this.#slots?.scroller.removeEventListener('scroll', this.#onScroll);
    this.#slots?.scroller.removeEventListener('wheel', this.cancelScrollAnimation);
    this.#slots?.scroller.removeEventListener('pointerdown', this.#onPointerDown);
    this.#slots?.destroy();
    this.#slots = null;
    for (const set of Object.values(this.#ls)) set.clear();
    this.#book = null;
  }

  // ───────────── Extras for smoothScroller / autoScroller / key router (M1.4) ─────────────

  /** The element that scrolls (wheel/touchpad scroll it natively). */
  get scrollElement(): HTMLElement | null {
    return this.#slots?.scroller ?? null;
  }
  getScrollTop(): number {
    return this.#slots?.scroller.scrollTop ?? 0;
  }
  setScrollTop(px: number): void {
    const sc = this.#slots?.scroller;
    if (!sc) return;
    this.cancelScrollAnimation();
    this.#position.reset();
    sc.scrollTop = clamp(px, 0, this.getMaxScroll());
  }
  /** How far reading goes down: to the end of the text, or not at all when the view is past it. */
  getMaxScroll(): number {
    return Math.max(this.#endTop(), this.getScrollTop());
  }
  /** scrollTop that shows the last line of the book at the bottom. */
  #endTop(): number {
    const slots = this.#slots;
    return slots ? Math.max(0, slots.layout.textEnd - slots.scroller.clientHeight) : 0;
  }
  /**
   * The last section from track y on whose height is only an estimate, -1 when all are known. Where
   * there is one, the end of the book can be further down (a picture is estimated as a few lines).
   */
  #estimatedBelow(y: number): number {
    const layout = this.#slots?.layout;
    if (!layout) return -1;
    let i = layout.count - 1;
    for (const first = layout.indexAt(y); i >= first; i--) if (!layout.isMeasured(i)) return i;
    return -1;
  }
  /** Loads what shares the last screen, so that #endTop is right. False: called off meanwhile. */
  async #measureEnd(signal?: AbortSignal): Promise<boolean> {
    const slots = this.#slots;
    if (!slots) return false;
    let i = this.#estimatedBelow(this.#endTop());
    while (i >= 0) {
      this.#pin(i, 1);
      try {
        await slots.ensureMounted(i, Math.max(this.#budget, this.#opts.maxMounted));
      } finally {
        this.#pin(i, -1);
      }
      if (signal?.aborted || this.#slots !== slots) return false;
      if (!slots.layout.isMeasured(i)) break;
      i = this.#estimatedBelow(this.#endTop());
    }
    return true;
  }
  getViewportHeight(): number {
    return this.#slots?.scroller.clientHeight ?? 0;
  }
  /** Current line height in px (tap scroll = scroll.tapLines × this). */
  getPixelSize(): number {
    return 1 / (window.devicePixelRatio || 1);
  }
  getLineHeight(): number {
    return this.#style?.lineHeightPx ?? 0;
  }
  get sectionCount(): number {
    return this.#book?.sections.length ?? 0;
  }
  /** Section under the reading line. */
  /** Scroll + one page always shows one page (never a spread, FR-LM-0). */
  getEffectivePagesPerView(): 1 | 2 {
    return 1;
  }
  /** No-op: one page has no spread to fall back from. Kept for API parity. */
  setMinSpreadWidth(px: number): void {
    void px;
  }
  getSectionIndex(): number {
    return Math.max(0, this.#section);
  }
  setPageOverlapLines(n: number): void {
    this.#opts.pageOverlapLines = Math.max(0, Math.floor(n));
  }
  /** Home/End: current section; Ctrl+Home/End: first/last (KB-04). */
  goToSectionEdge(index: number, edge: 'start' | 'end', signal?: AbortSignal): Promise<void> {
    return this.#goToEdge(index, edge, 'goto', signal);
  }
  async #goToEdge(index: number, edge: 'start' | 'end', reason: RelocateReason, signal?: AbortSignal): Promise<void> {
    const n = this.sectionCount;
    if (n === 0) return;
    const i = clamp(Math.floor(index), 0, n - 1);
    // The first section's start is the top of the book and the last section's end is its bottom
    // (the track's trailing padding included), so Ctrl+End really is the end of the book (N1).
    const bookEnd = edge === 'end' && i === n - 1;
    if (bookEnd && this.#estimatedBelow(this.#endTop()) >= 0 && !(await this.#measureEnd(signal))) return;
    const slots = this.#slots;
    if (slots?.frameAt(i)) {
      const top = slots.layout.contentTop(i);
      const y =
        edge === 'start'
          ? this.#startY(i)
          : bookEnd
            ? this.#endTop()
            : Math.max(0, top + slots.layout.contentHeight(i) - slots.scroller.clientHeight);
      // The start of a last short section lies beyond the reach of a scroll animation.
      if (y <= this.#endTop() && Math.abs(y - this.getScrollTop()) <= 2 * this.getViewportHeight()) {
        this.#motion.to(y, this.#reducedMotion());
        return;
      }
    }
    await this.#navigate(i, () => {
      const { layout, scroller } = this.#slots!;
      const y =
        edge === 'start' ? this.#startY(i)
        : bookEnd ? this.#endTop()
        : layout.contentTop(i) + layout.contentHeight(i) - scroller.clientHeight;
      return { y, range: null };
    }, reason, undefined, signal);
  }
  /**
   * The end of a chapter: its last line at the bottom of the view, clear of what lies over it. `end` is
   * where the next one starts, null at the end of the book. A chapter that fits the view is shown from
   * its start, never with more above it.
   */
  async goToChapterEnd(start: ChapterEdge, end: ChapterEdge | null, signal?: AbortSignal): Promise<void> {
    const index = endSection(end, this.sectionCount);
    const slots = this.#slots;
    if (!slots || index < 0 || index >= this.sectionCount) return;
    const place = (): { y: number; range: Range | null } | null => {
      const { layout, scroller } = slots;
      const f = slots.frameAt(index);
      if (!f) return null;
      const next = end && edgeTarget(this.#book, end, f);
      const last = next && lastBefore(f, next).map((at) => ('nodeType' in at ? at.getBoundingClientRect() : positionBox(at))?.bottom ?? 0);
      const bottom = last
        ? Math.max(targetTop(next) ?? 0, Math.max(0, ...last) + CHAPTER_END_PX)
        : layout.contentHeight(index) + CHAPTER_END_PX;
      const y = end ? layout.contentTop(index) + bottom - scroller.clientHeight : this.#endTop();
      const first = slots.frameAt(start.index);
      if (!first?.doc) return { y, range: null }; // it starts sections before
      const own = edgeTarget(this.#book, start, first);
      const top = own ? layout.contentTop(start.index) + (targetTop(own) ?? 0) - startInset(this.#style?.marginYPx ?? 0) : this.#startY(start.index);
      if (y >= top) return { y, range: null };
      return { y: top, range: start.index === index ? firstOf(f, own) : null };
    };
    const to = place();
    if (to && !to.range && Math.abs(to.y - this.getScrollTop()) <= 2 * this.getViewportHeight()) {
      this.#motion.to(to.y, this.#reducedMotion());
      return;
    }
    await this.#navigate(index, place, 'goto', undefined, signal);
  }
  /** Dev perf overlay and spike measurements (ADR-001). */
  debugStats(): { mounted: number[]; pxPerUnit: number; anchoring: AnchorStats } | null {
    const s = this.#slots;
    return s
      ? { mounted: s.mountedIndices(), pxPerUnit: s.pxPerUnit, anchoring: { ...s.stats } }
      : null;
  }

  // ───────────── Internals ─────────────

  #onScroll = (): void => {
    this.#scheduleUpdate();
    const now = performance.now();
    this.#movingSince ||= now;
    // Auto-scroll never rests: without a limit the position, its save and the stats stand still.
    const wait = Math.min(this.#opts.settleMs, Math.max(0, this.#movingSince + MAX_UNREPORTED_MS - now));
    window.clearTimeout(this.#settleTimer);
    this.#settleTimer = window.setTimeout(() => this.#onSettle(), wait);
  };

  #scheduleUpdate(): void {
    if (this.#raf) return;
    this.#raf = requestAnimationFrame(() => {
      this.#raf = 0;
      this.#update();
    });
  }

  /** Mount window + current-section tracking. Runs at most once per frame. */
  #update(): void {
    const slots = this.#slots;
    const style = this.#style;
    if (!slots || !style || slots.layout.count === 0) return;
    const st = slots.scroller.scrollTop;
    const vh = slots.scroller.clientHeight;
    const v = this.#velocity.sample(st, performance.now());
    const firstVisible = slots.layout.indexAt(st);
    const lastVisible = slots.layout.indexAt(st + Math.max(0, vh - 1));
    this.#budget = mountBudget(firstVisible, lastVisible, this.#opts.maxMounted);
    const win = selectWindow({
      firstVisible,
      lastVisible,
      count: slots.layout.count,
      radius: Math.abs(v) > FAST_VIEWPORTS_PER_SEC * vh ? 2 : 1,
      maxMounted: this.#opts.maxMounted,
      direction: v > 1 ? 1 : v < -1 ? -1 : 0,
    });
    slots.reconcile(win, this.#pinned, this.#budget);
    const cur = slots.layout.indexAt(st + 0.5 * style.lineHeightPx);
    if (cur !== this.#section) {
      this.#section = cur;
      this.#emit('section', { index: cur });
    }
  }

  #onSettle(): void {
    this.#movingSince = 0;
    const slots = this.#slots;
    const style = this.#style;
    if (!slots || !style) return;
    const a = this.#anchor(slots, style);
    // Section not loaded yet: emit the approximate locator now, the exact one once it is ready.
    this.#settlePending = !a.range;
    if (a.range) slots.textAnchor = textAnchorOf(a);
    this.#emitRelocate(a === this.#reported ? 'resize' : 'scroll', a, true);
  }

  #onSectionReady(f: SectionFrame): void {
    // Until now the position was only an estimate.
    if (this.#held?.anchor.index === f.index && !this.#held.anchor.range) this.#held = null;
    if (f.doc) this.#emit('load', { index: f.index, doc: f.doc });
    if (this.#settlePending) this.#onSettle();
    this.#checkEnd();
  }

  /** Real heights moved the end of the book under a resting view: that is a new position (N1). */
  #checkEnd(): void {
    if (this.#lastEnd !== null && this.isAtEnd() !== this.#lastEnd) this.#onScroll();
  }

  /**
   * The reading position. It is the place the reader last scrolled or jumped to, and stays exactly
   * that through resizes and style changes: taking a new one from each new layout would pick the
   * start of the new top line, and so creep back through the book.
   */
  #anchor(slots: FlowSlots, style: CompiledStyle): Anchor {
    const top = slots.scroller.scrollTop;
    if (!this.#held || !at(top, this.#held.top)) this.#held = { anchor: captureAnchor(slots, style), top };
    return this.#held.anchor;
  }

  #locator(slots: FlowSlots, a: Anchor): Locator {
    const saved = this.#held?.anchor === a ? this.#held.locator : undefined;
    return saved ?? locatorOf(slots, a, this.#sizes, this.#opts.locatorBridge, this.isAtEnd());
  }

  #startY(i: number): number {
    return this.#slots!.layout.startY(i, startInset(this.#style?.marginYPx ?? 0));
  }

  /** The chapter the reader is in has to be placed again from the saved position; others just fill in. */
  #retry(i: number): void {
    const h = this.#held;
    if (h?.locator && h.anchor.index === i && at(this.getScrollTop(), h.top)) this.#emit('retry', h.locator);
    else void this.#slots?.ensureMounted(i, Math.max(this.#budget, this.#opts.maxMounted));
  }

  #restore(a: Anchor): void {
    const slots = this.#slots;
    if (!slots) return;
    const t = restoreTarget(slots, a);
    this.#position.reset();
    slots.scroller.scrollTop = t.scrollTop;
    this.#held = { ...this.#held, anchor: a, top: slots.scroller.scrollTop };
    if (t.exact) slots.textAnchor = textAnchorOf(a);
    this.#emit('layout', null);
  }

  /** `ifNew`: only when it is another position than the last one. */
  #emitRelocate(reason: RelocateReason, anchor?: Anchor, ifNew = false): void {
    const slots = this.#slots;
    const style = this.#style;
    if (!slots || !style) return;
    const a = anchor ?? this.#anchor(slots, style);
    const locator = this.#locator(slots, a);
    // The end of the book is a position of its own (N1): reaching it changes the progress to 1
    // even when the first character on screen stays the same. So are a picture and the text below
    // it, which share a char offset and differ in the CFI only.
    const key = `${locator.sectionIndex}:${locator.charOffset}:${locator.cfi ?? ''}:${a.range ? 1 : 0}:${locator.progress === 1}`;
    this.#lastEnd = this.isAtEnd();
    this.#reported = a;
    if (ifNew && key === this.#lastKey) return;
    this.#lastKey = key;
    this.#emit('relocate', { locator, reason });
  }

  async #goToLocator(loc: Locator, reason: RelocateReason, signal?: AbortSignal): Promise<boolean> {
    if (isBookEnd(loc) && this.sectionCount > 0) {
      if (!(await this.#measureEnd(signal))) return true; // called off
      await this.#goToEdge(this.sectionCount - 1, 'end', reason, signal);
      // A last short section that was scrolled to its start shows the end of the book as well.
      if (!(loc.sectionIndex < this.sectionCount && this.#slots && this.#startY(loc.sectionIndex) > this.#endTop() + END_TOLERANCE_PX))
        return true;
    }
    for (const attempt of locatorAttempts(loc, this.#sizes, this.#opts.locatorBridge)) {
      const a = attempt();
      if (!a || !(a[0] >= 0 && a[0] < this.sectionCount)) continue;
      const r = await this.#navigate(a[0], a[1], reason, loc, signal);
      if (r !== false) return true; // done, or called off: stop either way
    }
    return false;
  }

  /**
   * Mount `index`, then jump so the placement's line is at the viewport top. Only the target is
   * mounted first, so the old view stays on screen until the jump (no blank flash); neighbours mount
   * afterwards via #update and their measured heights are absorbed by anchoring.
   * A section that cannot be displayed is shown as such: its notice comes into view, and `loc` stays
   * the reading position. Returns false if the placement failed, 'stale' if it was called off
   * (`signal`): the reader has moved on by themselves or is being taken elsewhere.
   */
  async #navigate(
    index: number,
    place: Placement,
    reason: RelocateReason = 'goto',
    loc?: Locator,
    signal?: AbortSignal,
  ): Promise<boolean | 'stale'> {
    const slots = this.#slots;
    if (!slots) return false;
    if (signal?.aborted) return 'stale';
    this.cancelScrollAnimation();
    this.#pin(index, 1);
    try {
      const f = await slots.ensureMounted(index, Math.max(this.#budget, this.#opts.maxMounted));
      if (signal?.aborted || this.#slots !== slots) return 'stale';
      const style = this.#style;
      const failed = !f && slots.hasFailed(index);
      if ((!f && !failed) || !style) return false;
      const contentTop = slots.layout.contentTop(index);
      const startY = this.#startY(index);
      const lead = reason === 'goto' ? startInset(style.marginYPx) : 0;
      const p = f ? place(f, { contentTop, startY, lead }) : { y: startY, range: null };
      if (!p) return false;
      this.#position.reset();
      slots.scroller.scrollTop = Math.max(0, p.y);
      const top = slots.scroller.scrollTop;
      // The position is the target, even where the view shows a little more above it.
      const y = p.range ? rangeTop(p.range) : null;
      let a: Anchor;
      if (y !== null) a = { index, range: p.range, viewportY: contentTop + y - top, fraction: 0 };
      else if (failed) a = { index, range: null, viewportY: 0, fraction: 0 };
      else a = captureAnchor(slots, style);
      this.#held = { anchor: a, top, locator: failed ? loc : undefined };
      slots.textAnchor = textAnchorOf(a);
      this.#update();
      this.#emitRelocate(reason, a);
      return true;
    } finally {
      this.#pin(index, -1);
    }
  }

  /** Pins are counted so overlapping navigations to the same section do not unpin each other. */
  #pin(index: number, delta: 1 | -1): void {
    const c = (this.#pinCount.get(index) ?? 0) + delta;
    if (c > 0) {
      this.#pinCount.set(index, c);
      this.#pinned.add(index);
    } else {
      this.#pinCount.delete(index);
      this.#pinned.delete(index);
    }
  }

  #emit<K extends RendererEventName>(ev: K, payload: RendererEventMap[K]): void {
    for (const cb of this.#ls[ev] as Set<(e: RendererEventMap[K]) => void>) {
      try {
        cb(payload);
      } catch (e) {
        console.error(`[FlowRenderer] ${ev} listener failed`, e);
      }
    }
  }
}
