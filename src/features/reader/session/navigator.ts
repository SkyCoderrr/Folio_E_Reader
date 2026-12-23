/**
 * Where the reader is being taken: to a chapter, a bookmark, a link in the text, a match, a passage,
 * an end of a chapter, or a step back or forward. There is one such navigation at a time. The next
 * one calls it off, and so does the reader who goes on by themselves (takeOver); whatever still
 * waits for it (a section that is loading, the scan of a search, the place of a note) looks at its
 * signal. Once the renderer reports the arrival it goes into the way back (JumpHistory).
 *
 * The pages can be made anew at any moment (another layout, a TXT divided or decoded anew). What was
 * under way in the old ones, and what is asked for until the new ones are up, is done on those.
 */
import type { Locator } from '@contract/types';
import type { ScrollRenderer } from '../../../engine/renderers/createRenderer';
import { isBookEnd } from '../../../engine/renderers/flow/flowAnchor';
import type { GoToTarget, RelocateReason } from '../../../engine/renderers/Renderer';
import { hitInView, showHit } from '../../search/showHit';
import type { TocSpan } from '../../toc/tocModel';
import { ArrivalCue } from './arrivalCue';
import { chapterBounds } from './chapterBounds';
import { JumpHistory, type JumpHistoryView, type JumpSnapshot } from './jumpHistory';

/** 'match': of a search. 'again': the same place once more, after its chapter could not be shown. */
export type NavigationReason = 'jump' | 'match' | 'back' | 'forward' | 'again';

/** What the reader asked for, to be done on the pages that are up. */
interface Request<T extends GoToTarget | null = GoToTarget | null> {
  reason: NavigationReason;
  /** The place, when it is one of its own and not told from where the reader is. */
  target: T;
  count: number;
  go(renderer: ScrollRenderer, target: T): void;
}

export class Navigation {
  readonly reason: NavigationReason;
  readonly #abort = new AbortController();
  readonly signal = this.#abort.signal;
  /** The renderer has been sent there. Before that, the place itself is still being looked for. */
  sent = false;
  request: Request | null = null;
  /** The page the way back leads to; null when there is nothing (more) to add to the history. */
  origin: Locator | null = null;
  /** Back or forward: how many entries of the history. */
  count = 1;
  /** The place is close by in scroll view: the view glides there, and that is reported as scrolling. */
  glides = false;
  /** Where the tick goes when the target is not the first line of the view (ArrivalCue). */
  line: Locator | null = null;
  /** No tick: the target is plain to see. */
  quiet = false;

  constructor(reason: NavigationReason) {
    this.reason = reason;
  }
  callOff(): void {
    this.#abort.abort();
  }
}

/**
 * What the reader does with the text (wheel, press, touch, selecting) goes on from this place. A press
 * on pages may turn one. In scroll view a plain press goes nowhere, so a place that is still loading
 * may come; the scroll bar and the middle button (the browser's own scrolling) do move the text.
 */
export function readsOn(e: Event, renderer: ScrollRenderer | null): boolean {
  if (e.type === 'wheel') return !(e as WheelEvent).ctrlKey;
  if (e.type !== 'pointerdown' && e.type !== 'touchstart') return true;
  if (renderer?.kind !== 'continuous') return true;
  const { button, offsetX, target } = e as PointerEvent;
  const view = renderer.scrollElement;
  return button === 1 || (!!view && target === view && offsetX >= view.clientWidth);
}

export interface NavigatorHooks {
  /** The reading surface. */
  host: HTMLElement;
  /** Null until the text is on screen. */
  renderer(): ScrollRenderer | null;
  spans(): readonly TocSpan[];
  /** Ends what moves the text. `glide`: a running page glide may go on, the next one takes it up. */
  stopMotion(glide?: boolean): void;
  /** The reader goes to a place that is no match of the search. */
  leaveSearch(): void;
  /** The way back is another one now. */
  historyChanged(view: JumpHistoryView): void;
  /** The tick has to be drawn again. */
  cueChanged(): void;
  /** The place cannot be shown; `error`: something went wrong on the way. */
  failed(error?: unknown): void;
}

type Move = (renderer: ScrollRenderer, signal: AbortSignal) => Promise<void>;
type Details = Partial<Pick<Navigation, 'quiet' | 'line' | 'count'>> & {
  /** To an end of a chapter or the book, which the renderer may glide to. */
  toEdge?: boolean;
};

export class Navigator {
  readonly cue: ArrivalCue;
  readonly #hooks: NavigatorHooks;
  readonly #history: JumpHistory;
  #view: JumpHistoryView;
  /** The last navigation, until its arrival is reported. It can be called off by then. */
  #now: Navigation | null = null;

  constructor(hooks: NavigatorHooks, restored?: JumpSnapshot) {
    this.#hooks = hooks;
    const pagesAway = (at: Locator) => hooks.renderer()?.pagesAway(at) ?? Infinity;
    this.#history = new JumpHistory(
      { pagesAway, inSight: (at) => pagesAway(at) < (hooks.renderer()?.getEffectivePagesPerView() ?? 1) },
      restored,
    );
    this.#view = this.#history.view();
    this.cue = new ArrivalCue(hooks.cueChanged);
  }

  // ───────────── where to ─────────────

  /** Contents, bookmarks, links, Go to, the progress bar. */
  to(target: GoToTarget): void {
    this.#hooks.stopMotion();
    this.#hooks.leaveSearch();
    this.#ask('jump', target, (_, target) => {
      const toEdge = 'progress' in target && isBookEnd(target);
      this.#go('jump', (r, signal) => r.goTo(target, signal), { toEdge, quiet: toEdge });
    });
  }

  /** Start or end of the book (Ctrl+Home, Ctrl+End). */
  toEdge(edge: 'start' | 'end'): void {
    this.#hooks.stopMotion(true);
    this.#hooks.leaveSearch();
    this.#ask('jump', null, ({ sectionCount }) => this.#toSectionEdge(edge === 'start' ? 0 : sectionCount - 1, edge));
  }

  /** Home and End: the chapter of the contents the reader is in, not the file (chapterBounds). */
  toChapterEdge(edge: 'start' | 'end'): void {
    this.#hooks.stopMotion(true);
    this.#hooks.leaveSearch();
    this.#ask('jump', null, (renderer) => {
      const { start, end } = chapterBounds(this.#hooks.spans(), renderer.getLocator(), renderer.sectionCount);
      if (edge === 'end') this.#go('jump', (r, signal) => r.goToChapterEnd(start, end, signal), { toEdge: true, quiet: true });
      else if (start.href) this.#go('jump', (r, signal) => r.goTo({ href: start.href! }, signal), { quiet: true });
      else this.#toSectionEdge(start.index, 'start');
    });
  }
  #toSectionEdge(index: number, at: 'start' | 'end'): void {
    this.#go('jump', (r, signal) => r.goToSectionEdge(index, at, signal), { toEdge: true, quiet: true });
  }

  /** A passage: a highlight, or what is kept beside the page. */
  toPassage(locator: Locator): void {
    this.#hooks.leaveSearch();
    this.#toText('jump', locator);
  }
  toMatch(locator: Locator): void {
    this.#toText('match', locator);
  }
  #toText(reason: 'jump' | 'match', locator: Locator): void {
    this.#hooks.stopMotion();
    const { host } = this.#hooks;
    this.#ask(reason, locator, (renderer, locator) => {
      // In sight there is nowhere to go, but this is what the reader wants to see now.
      if (hitInView(renderer, { locator }, host)) return this.#now?.callOff();
      // A match is marked itself; a passage gets the tick, wherever in the view it lands.
      this.#go(reason, (r, signal) => showHit(r, { locator }, host, signal), { quiet: reason === 'match', line: locator });
    });
  }

  /** The Back pill, Alt+Left / Alt+Right, the side buttons of the mouse. */
  step(direction: 'back' | 'forward'): void {
    this.#hooks.stopMotion();
    this.#hooks.leaveSearch();
    const under = this.#underWay;
    // Pressed again before the first step has arrived, it goes one further.
    const entry = this.#history.entry(direction, under?.reason === direction ? under.count + 1 : 1);
    if (!entry) return;
    const { at, count } = entry;
    const toEdge = isBookEnd(at);
    this.#ask(direction, at, (_, at) => this.#go(direction, (r, signal) => r.goTo(at, signal), { toEdge, quiet: toEdge, count }), count);
  }

  /** "Try again" on the chapter shown: no jump, the reader stays where they are. */
  again(locator: Locator): void {
    const renderer = this.#hooks.renderer();
    if (renderer) this.#send(this.begin('again'), renderer, (r, signal) => r.goTo(locator, signal), { quiet: true });
  }

  /**
   * The reader has asked for a place that still has to be found. Whoever looks for it goes there only
   * if it was not called off meanwhile.
   */
  begin(reason: NavigationReason): Navigation {
    this.#now?.callOff();
    return (this.#now = new Navigation(reason));
  }

  /**
   * The reader moves by themselves: that is reading on, whatever was still under way. Pages that are
   * loading the next place do not turn, and without pages nothing moves: the reader is where they were.
   */
  takeOver(): void {
    const renderer = this.#hooks.renderer();
    if (!renderer) return; // nothing to read on in
    if (renderer.kind === 'paged') {
      if (renderer.loading) return;
      this.cue.clear(); // the page slides away under it
    }
    this.#now?.callOff();
  }

  get #underWay(): Navigation | null {
    return this.#now?.signal.aborted ? null : this.#now;
  }

  #ask<T extends GoToTarget | null>(reason: NavigationReason, target: T, go: Request<T>['go'], count = 1): void {
    this.#carryOut({ reason, target, count, go });
  }
  /** At once, or as soon as the pages are up (mounted). */
  #carryOut(request: Request): void {
    const renderer = this.#hooks.renderer();
    if (!renderer) return this.#wait(request, null);
    request.go(renderer, request.target);
    if (this.#underWay) this.#underWay.request = request;
  }
  #wait(request: Request, origin: Locator | null): void {
    Object.assign(this.begin(request.reason), { request, origin, count: request.count });
  }

  #go(reason: NavigationReason, move: Move, details: Details): void {
    const renderer = this.#hooks.renderer()!;
    // A second one before the first arrives still leaves from the first place.
    const first = this.#underWay?.origin;
    const here = this.#history.leave(renderer.getLocator(), reason === 'match');
    const nav = this.begin(reason);
    nav.origin = first ?? here;
    this.#send(nav, renderer, move, details);
  }

  #send(nav: Navigation, renderer: ScrollRenderer, move: Move, { toEdge = false, ...details }: Details): void {
    Object.assign(nav, details, { sent: true });
    const waited = () => this.#now === nav && !nav.signal.aborted;
    void move(renderer, nav.signal).then(
      () => waited() && this.#unreported(nav, renderer, toEdge),
      (error) => {
        if (!waited()) return;
        this.#now = null;
        this.#hooks.failed(error);
      },
    );
  }

  /** The renderer reports the arrival before it is done. If it did not, it glides there, or there is no such place. */
  #unreported(nav: Navigation, renderer: ScrollRenderer, toEdge: boolean): void {
    if (toEdge && renderer.kind === 'continuous') {
      nav.glides = true;
      // Where the view already stands at the edge nothing moves, but the step is taken.
      if (nav.reason === 'back' || nav.reason === 'forward') {
        this.#count(nav, renderer.getLocator());
        this.#publish();
      }
    } else {
      this.#now = null;
      this.#hooks.failed();
    }
  }

  // ───────────── what the renderer reports ─────────────

  /** The view is at another place. True when the reader was taken there, false when they read on to it. */
  relocated(at: Locator, reason: RelocateReason): boolean {
    const nav = this.#now;
    const taken = reason === 'goto' || (reason === 'scroll' && !!nav?.glides);
    if (taken) {
      this.#now = null;
      if (reason === 'goto') this.#showCue(nav, at);
      if (nav && !nav.signal.aborted) this.#count(nav, at);
    } else if (reason === 'scroll' && !this.#underWay?.origin) {
      this.#history.readOn(); // else it is the rest of earlier scrolling, while the place is loading
    }
    this.#publish();
    return taken;
  }

  #showCue(nav: Navigation | null, at: Locator): void {
    const renderer = this.#hooks.renderer();
    const far = !!nav?.origin && !!renderer && renderer.pagesAway(nav.origin) >= renderer.getEffectivePagesPerView();
    const line = nav?.line ?? (at.progress < 1 ? at : null);
    if (far && !nav.quiet && line) this.cue.show(line);
    else this.cue.clear();
  }

  #count(nav: Navigation, at: Locator): void {
    const { origin, reason, count } = nav;
    if (!origin) return;
    nav.origin = null;
    if (reason === 'back' || reason === 'forward') this.#history.stepped(reason, origin, count);
    else this.#history.arrived(origin, at);
  }

  /** The pages go. What is still under way in them has to wait for the next ones. */
  unmounted(): void {
    const nav = this.#now;
    if (!nav?.sent) return;
    const { request, origin } = nav;
    const arrived = !origin; // or no jump at all
    if (request && !arrived && !nav.signal.aborted) return this.#wait(request, origin);
    nav.callOff();
    this.#now = null;
  }
  /** The next pages are another division of the text: where a place of the old ones is on them. */
  carryOver(place: (target: GoToTarget) => GoToTarget): void {
    const nav = this.#now;
    if (nav?.request?.target) nav.request = { ...nav.request, target: place(nav.request.target) };
  }
  /** The new pages are up. */
  mounted(): void {
    const nav = this.#underWay;
    if (nav?.request && !nav.sent) this.#carryOut(nav.request);
  }

  // ───────────── the way back ─────────────

  get view(): JumpHistoryView {
    return this.#view;
  }
  /** Where one step back leads. */
  backTo(): Locator | null {
    return this.#history.entry('back', 1)?.at ?? null;
  }
  /** The reader put the pill away. */
  dismissOffer(): void {
    this.#history.dismiss();
    this.#publish();
  }
  /** The text was in front of the reader for this much longer. */
  stayed(ms: number): void {
    this.#history.stayed(ms);
  }
  /** The book was measured: progress values now have another basis. */
  rescale(progressOf: (at: Locator) => number): void {
    this.#history.rescale(progressOf);
    const nav = this.#now;
    if (nav?.origin) nav.origin = { ...nav.origin, progress: progressOf(nav.origin) };
    this.#publish();
  }
  #publish(): void {
    const next = this.#history.view();
    const now = this.#view;
    if (next.back === now.back && next.forward === now.forward && next.offer === now.offer) return;
    this.#view = next;
    this.#hooks.historyChanged(next);
  }

  /** The book is closed. What is worth keeping of the way back. */
  dispose(): JumpSnapshot {
    this.#now?.callOff();
    this.cue.clear();
    return this.#history.snapshot();
  }
}
