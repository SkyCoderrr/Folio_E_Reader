/**
 * Mouse, pen and touch in paged flow (LM-03): clicks that turn pages, and swipes. Pages are iframes,
 * so the same listeners go on the reader's root and on every section document, and one PagedPointer
 * follows the press wherever it lands.
 *
 *  - A mouse click turns the page in the margins only: the text is for selecting (marginZone).
 *  - A tap turns the page in the outer thirds; a horizontal swipe drags the page along.
 *  - A press that finds text selected on the page only clears it. A selection on another page goes too,
 *    but the reader cannot see it, so the click is still theirs.
 */
import { caretAt } from '../flow/sectionText';

export interface PagedPointerHooks {
  /** Page turn of a click or tap at host x; `onWord`: it hit a character of the text. */
  zoneAt(clientX: number, touch: boolean, onWord: () => boolean): -1 | 0 | 1;
  turn(dir: 1 | -1): void;
  /** A mouse or pen moves over the reader; `onWord` as in zoneAt. */
  hover(clientX: number, onWord: () => boolean): void;
  /** Text is selected on a page shown. */
  hasSelection(): boolean;
  /** On whatever page. */
  clearSelection(): void;
  /** The page follows the finger. dragStart: false = not now. dragEnd: travel, and speed in px/ms. */
  dragStart(): boolean;
  drag(dx: number): void;
  dragEnd(dx: number, velocity: number): void;
}

/** Finger travel before a touch is a swipe. */
const SLOP_PX = 10;
/** The release speed is measured over the last part of the swipe. */
const VELOCITY_WINDOW_MS = 100;
/** These use their clicks themselves. */
const INTERACTIVE = 'a[href], area[href], button, input, select, textarea, label, summary, audio, video[controls]';

interface Swipe {
  id: number;
  x: number;
  y: number;
  /** Travel at which the drag began (0 = still undecided): the page must not jump by the slop. */
  lead: number;
  samples: Array<{ t: number; x: number }>;
}

const noModifiers = (e: MouseEvent): boolean =>
  e.button === 0 && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey;

/** True when a character of the text is painted at this point of a section document. */
export function wordAt(doc: Document, x: number, y: number): boolean {
  const caret = caretAt(doc, x, y);
  if (!caret || caret.node.nodeType !== 3) return false;
  const data = (caret.node as Text).data;
  const range = doc.createRange();
  // The caret sits on either side of the character that was hit.
  for (const at of [caret.offset - 1, caret.offset]) {
    if (at < 0 || at >= data.length || !/\S/.test(data[at]!)) continue;
    range.setStart(caret.node, at);
    range.setEnd(caret.node, at + 1);
    for (const r of Array.from(range.getClientRects()))
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
  }
  return false;
}

export class PagedPointer {
  #hooks: PagedPointerHooks;
  #swipe: Swipe | null = null;
  /** The running press cleared a selection or was a swipe: its click is spoken for. */
  #spent = false;
  /** Its click still has to clear the selection (touch). */
  #clearing = false;

  constructor(hooks: PagedPointerHooks) {
    this.#hooks = hooks;
  }

  /** Listen on the root (`doc` null) or on a section document; `left` = host x of its left edge. */
  attach(target: HTMLElement | Document, doc: Document | null, left: () => number): () => void {
    const off: Array<() => void> = [];
    const on = <E extends Event>(type: string, fn: (e: E) => void, capture = false, passive = true): void => {
      const o = { capture, passive };
      target.addEventListener(type, fn as EventListener, o);
      off.push(() => target.removeEventListener(type, fn as EventListener, o));
    };
    const onWord = (e: MouseEvent) => (): boolean => !!doc && wordAt(doc, e.clientX, e.clientY);
    const zone = (e: MouseEvent): -1 | 0 | 1 =>
      this.#hooks.zoneAt(left() + e.clientX, (e as PointerEvent).pointerType === 'touch', onWord(e));
    on<PointerEvent>('pointerdown', (e) => this.#down(e), true);
    on<PointerEvent>('pointermove', (e) => {
      if (e.pointerType === 'touch') this.#move(e);
      else this.#hooks.hover(left() + e.clientX, onWord(e));
    });
    on<PointerEvent>('pointerup', (e) => this.#up(e, false), true);
    on<PointerEvent>('pointercancel', (e) => this.#up(e, true), true);
    on<MouseEvent>(
      'mousedown',
      (e) => {
        // Fast clicks in a margin turn page after page; they must not select a word beside it.
        if (e.detail > 1 && noModifiers(e) && zone(e) !== 0) e.preventDefault();
      },
      false,
      false,
    );
    on<MouseEvent>('click', (e) => {
      const spent = this.#spent;
      if (this.#clearing) this.#hooks.clearSelection();
      this.#spent = this.#clearing = false;
      if (spent || e.defaultPrevented || !noModifiers(e)) return;
      if ((e.target as Element | null)?.closest?.(INTERACTIVE)) return;
      if (this.#hooks.hasSelection()) return; // the end of a text selection is not a page turn
      const dir = zone(e);
      if (dir !== 0) this.#hooks.turn(dir);
    });
    return () => {
      for (const f of off) f();
    };
  }

  #down(e: PointerEvent): void {
    if (this.#swipe) this.#finish(0, 0); // a second finger, or a touch whose end never came
    this.#spent = this.#clearing = false;
    if (e.button !== 0 || e.isPrimary === false) return;
    if (this.#hooks.hasSelection()) {
      // The browser clears the selection of the document that was pressed, not of another page's.
      // A touch may still be a long press on the selection: that waits for the tap.
      this.#spent = true;
      this.#clearing = e.pointerType === 'touch';
      if (!this.#clearing && !e.shiftKey) this.#hooks.clearSelection();
      return;
    }
    if (!e.shiftKey) this.#hooks.clearSelection(); // Shift extends it from page to page
    if (e.pointerType === 'touch')
      this.#swipe = { id: e.pointerId, x: e.screenX, y: e.screenY, lead: 0, samples: [{ t: e.timeStamp, x: e.screenX }] };
  }

  // Screen coordinates: the page under the finger moves with it, so its own would stand still.
  #move(e: PointerEvent): void {
    const s = this.#swipe;
    if (!s || e.pointerId !== s.id) return;
    const dx = e.screenX - s.x;
    const dy = e.screenY - s.y;
    if (s.lead === 0) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP_PX) return;
      // Vertical, a long press that selected text, or the reader is busy: not a swipe.
      if (Math.abs(dx) < 1.2 * Math.abs(dy) || this.#hooks.hasSelection() || !this.#hooks.dragStart()) {
        this.#swipe = null;
        return;
      }
      s.lead = Math.sign(dx) * SLOP_PX;
      this.#spent = true;
    }
    s.samples.push({ t: e.timeStamp, x: e.screenX });
    while (s.samples.length > 2 && e.timeStamp - s.samples[0]!.t > VELOCITY_WINDOW_MS) s.samples.shift();
    this.#hooks.drag(dx - s.lead);
  }

  #up(e: PointerEvent, cancelled: boolean): void {
    const s = this.#swipe;
    if (!s || e.pointerId !== s.id) return;
    if (cancelled || s.lead === 0) return this.#finish(0, 0);
    const from = s.samples.find((p) => e.timeStamp - p.t <= VELOCITY_WINDOW_MS);
    const dt = from ? e.timeStamp - from.t : 0;
    this.#finish(e.screenX - s.x, from && dt > 0 ? (e.screenX - from.x) / dt : 0);
  }

  #finish(dx: number, velocity: number): void {
    const dragged = this.#swipe !== null && this.#swipe.lead !== 0;
    this.#swipe = null;
    if (dragged) this.#hooks.dragEnd(dx, velocity);
  }
}
