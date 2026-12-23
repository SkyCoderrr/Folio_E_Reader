import type { ScrollSettings } from '@contract/types';
import defaults from '../../../contract/settings.defaults.json';
import { browserClock, minStep, ScrollAnimation, type FrameClock } from './scrollAnimation';
export type { FrameClock } from './scrollAnimation';

interface Pages {
  /** There is a page in this direction (false at the start / end of the book). */
  canPage(direction: 1 | -1): boolean;
}

/** A view scrolled by pixels (FlowRenderer): held arrows glide, release decelerates. */
export interface ContinuousTarget extends Pages {
  readonly kind: 'continuous';
  /** One screen on or back. */
  page(direction: 1 | -1): void;
  scrollBy(px: number): void;
  getScrollTop(): number;
  getMaxScroll(): number;
  getLineHeight(): number;
  /** One device pixel in CSS px: the smallest step the view can show (G-PM4). */
  getPixelSize(): number;
}

/**
 * A view that moves by whole pages (PaginatorRenderer, ADR-005). A key press is one hold:
 * holdStart turns one page at once and says whether the view then follows the held key with
 * continuous travel (two-page filmstrip) or not; holdMove is that travel and returns false at the
 * book edge; holdEnd (release, stop, edge) settles on a page. A view that does not follow the key
 * turns page after page while it is held (PAGE_REPEAT_*), as long as canPage says there is one.
 */
export interface PagedTarget extends Pages {
  readonly kind: 'paged';
  holdStart(direction: 1 | -1): boolean;
  holdMove(px: number): boolean;
  holdEnd(): void;
  /** The wheel, turned over something that lies on the pages. */
  wheel(e: WheelEvent): void;
}

export type ScrollTarget = ContinuousTarget | PagedTarget;
/** What a held key moves by. A view of whole pages knows only pages. */
export type HoldUnit = 'line' | 'page';

/** Velocity the key-down ramp starts from: >= 1 px per frame at every refresh rate up to 240 Hz. */
export const START_FLOOR_PX_S = 240;
/**
 * Distance a continuous press moves on the keydown itself, so the first frame painted after the
 * key already shows motion (otherwise the first move waits for the next animation frame, which
 * runs after that frame's other callbacks). The ramp continues from there.
 */
export const PRESS_LEAD_PX = 1;
/**
 * A held key that moves by whole pages: the first repeat waits long enough that a slow press
 * stays one page (the Windows default key delay), then a page as soon as the last slide is done.
 */
export const PAGE_REPEAT_DELAY_MS = 500;
export const PAGE_REPEAT_MS = 200;
const WHEEL_GLIDE_MS = 150;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Frame-time integration; OS key repeat never contributes distance. */
export class SmoothScroller {
  private frame = 0;
  private direction: 1 | -1 | 0 = 0;
  private unit: HoldUnit = 'line';
  private started = 0;
  private last = 0;
  private velocity = 0;
  private travelled = 0;
  private initialVelocity = 0;
  private nextPage = 0;
  /** Timestamp of the last frame the held motion ran in (a repeat in the same frame is no new frame). */
  private lastFrame = -Infinity;
  private glide: ScrollAnimation | null;
  constructor(
    private target: ScrollTarget,
    public settings: ScrollSettings = { ...defaults.scroll },
    private clock: FrameClock = browserClock,
    private reducedMotion = false,
  ) {
    this.glide = target.kind === 'continuous' ? new ScrollAnimation(target, clock) : null;
  }
  setReducedMotion(value: boolean) {
    this.reducedMotion = value;
    if (value) this.stop();
  }
  press(direction: 1 | -1, unit: HoldUnit = 'line') {
    if (direction === this.direction && this.unitOf(unit) === this.unit) return;
    const previousVelocity = this.velocity;
    this.stop();
    // PRD 11: the ease-in must not start at ~0 velocity, or the integer scroll position hides the
    // first frames. The ramp starts from a small floor velocity in the pressed direction.
    this.initialVelocity =
      previousVelocity * direction >= START_FLOOR_PX_S ? previousVelocity : direction * START_FLOOR_PX_S;
    this.direction = direction;
    this.unit = this.unitOf(unit);
    this.started = this.last = this.clock.now();
    this.lastFrame = -Infinity;
    this.travelled = 0;
    const target = this.target;
    if (target.kind === 'paged' || unit === 'page') {
      if (!this.turn(direction) || this.reducedMotion) {
        this.nextPage = this.started + PAGE_REPEAT_DELAY_MS;
        this.frame = this.clock.request(this.repeatPage);
        return;
      }
    } else if (this.reducedMotion) {
      target.scrollBy(direction * this.settings.tapLines * target.getLineHeight());
      return;
    } else {
      target.scrollBy(direction * PRESS_LEAD_PX);
      this.travelled = PRESS_LEAD_PX;
      if (this.atEdge(direction)) return this.stop();
    }
    this.frame = this.clock.request(this.tick);
  }
  release(direction: 1 | -1, unit: HoldUnit = 'line') {
    if (this.direction !== direction || this.unitOf(unit) !== this.unit) return;
    const target = this.target;
    // No glide: the page that is turning ends its turn (a page target settles in holdEnd).
    if (target.kind === 'paged' || unit === 'page') return this.stop();
    const now = this.clock.now();
    // Integrate the interval since the last paint before changing trajectories.
    // It is delivered by the next glide frame, never as a keyup-time write.
    const velocity = this.heldVelocity(now);
    const pending = this.integrate(this.last, now);
    const travelled = this.travelled + Math.abs(pending);
    const at = target.getScrollTop();
    this.stop();
    if (this.reducedMotion || !this.glide) return;
    if (now - this.started < 120) {
      const remaining = Math.max(0, this.settings.tapLines * target.getLineHeight() - travelled);
      // Deliver the pending held interval once, outside the release curve.
      this.glide.to(at + pending + direction * remaining, false, 200, velocity, pending);
      return;
    }
    if (this.settings.stopDecelMs > 0) {
      // Integral of v0 * (1-t)^2: v0 * duration / 3. Exact finite ease-out.
      this.glide.to(
        at + pending + (velocity * this.settings.stopDecelMs) / 3000,
        false,
        this.settings.stopDecelMs,
      );
    }
  }
  /**
   * The wheel, turned over something that lies on the text. It moves the view as if it were over the
   * text: pages by their own rule, a scrolled view with the short glide of the browser, which takes up
   * the notches that follow.
   */
  wheel(e: WheelEvent) {
    const target = this.target;
    if (target.kind === 'paged') return target.wheel(e);
    const glide = this.glide!;
    const at = glide.active ? glide.destination : target.getScrollTop();
    glide.to(at + (e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY), this.reducedMotion, WHEEL_GLIDE_MS, glide.velocity || undefined);
  }
  stop() {
    this.clock.cancel(this.frame);
    this.frame = 0;
    this.glide?.stop();
    if (this.direction !== 0 && this.target.kind === 'paged') this.target.holdEnd();
    this.direction = 0;
    this.velocity = 0;
  }
  private unitOf(asked: HoldUnit): HoldUnit {
    return this.target.kind === 'paged' ? 'page' : asked;
  }
  /** One page now; true when the view follows the held key from there (PagedTarget). */
  private turn(direction: 1 | -1): boolean {
    if (this.target.kind === 'paged') return this.target.holdStart(direction);
    this.target.page(direction);
    return false;
  }
  private atEdge(direction: 1 | -1): boolean {
    const t = this.target as ContinuousTarget;
    const at = t.getScrollTop();
    return direction < 0 ? at <= 0 : at >= t.getMaxScroll();
  }
  private heldVelocity(time: number) {
    const elapsed = Math.max(0, time - this.started);
    const ramp =
      this.reducedMotion || !this.settings.startRampMs
        ? 1
        : clamp01(elapsed / this.settings.startRampMs);
    const accel = this.settings.acceleration
      ? 1 + (this.settings.accelMax - 1) * clamp01(elapsed / this.settings.accelRampMs)
      : 1;
    return (
      this.initialVelocity * (1 - ramp) + this.direction * this.settings.arrowSpeed * ramp * accel
    );
  }
  private integrate(from: number, time: number): number {
    // Integrate at <= 2ms intervals so refresh rate changes do not change distance.
    let delta = 0;
    for (let t = from; t < time;) {
      const end = Math.min(time, t + 2);
      const mid = (t + end) / 2;
      const v = this.heldVelocity(mid);
      delta += (v * (end - t)) / 1000;
      t = end;
    }
    return delta;
  }
  /** The OS repeat never reaches the scroller (keyRouter drops it), so a held key repeats here. */
  private repeatPage = (time: number) => {
    const direction = this.direction as 1 | -1;
    this.frame = 0;
    if (!this.target.canPage(direction)) return;
    if (time >= this.nextPage) {
      this.nextPage = time + PAGE_REPEAT_MS;
      this.turn(direction);
    }
    this.frame = this.clock.request(this.repeatPage);
  };
  private tick = (time: number) => {
    const target = this.target;
    // One clock (G-PM4): a frame stamped before the key press (its frame began before the event
    // was handled) adds no time and never moves `last` backwards; it still shows a step.
    const now = Math.max(time, this.last);
    const integrated = this.integrate(this.last, now);
    const step = target.kind === 'continuous' && time > this.lastFrame ? minStep(target) : 0;
    this.lastFrame = time;
    const delta = Math.abs(integrated) < step ? this.direction * step : integrated;
    this.velocity = this.heldVelocity(now);
    this.last = now;
    this.travelled += Math.abs(delta);
    let moving: boolean;
    if (target.kind === 'paged') moving = target.holdMove(delta);
    else {
      target.scrollBy(delta);
      moving = delta === 0 || !this.atEdge(delta > 0 ? 1 : -1);
    }
    if (moving) this.frame = this.clock.request(this.tick);
    else this.stop();
  };
}
