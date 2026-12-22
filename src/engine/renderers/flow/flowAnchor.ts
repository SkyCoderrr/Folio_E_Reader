/**
 * Reading-position logic for FlowRenderer: capture the first visible character (PRD §9.4) as an
 * Anchor, restore it after a relayout, turn it into a Locator, and turn a Locator / href back into
 * a placement (where to scroll once the target section is mounted).
 */
import type { Locator } from '@contract/types';
import type { ResolvedHref } from '../../book/BookSource';
import type { CompiledStyle } from '../../style/types';
import { beforeEnd, bookProgress, clamp, locateProgress, sectionWeights } from './flowMath';
import type { FlowSlots, TextAnchor } from './flowSlots';
import type { SectionFrame } from './sectionFrame';
import {
  firstContentFrom,
  firstVisibleRange,
  inkOffset,
  mediaAt,
  mediaOf,
  nothingBefore,
  offsetOfBoundary,
  rangeAtOffset,
  rangeBefore,
  rangeTop,
  sectionString,
  sideOf,
  snippetAt,
  targetTop,
  type SectionText,
} from './sectionText';
import { findNearestSnippet } from './textOffsets';
import { pictureOffset, type ContentsAnchor } from '../pictureOffset';

/**
 * Optional CFI / TXT bridge, implemented by locator.ts (M1.5b) on top of foliate-js epubcfi.
 * `sectionChars` is the one basis of Locator.progress (body-text UTF-16 length per section: the
 * TXT manifest, or the measured EPUB sections); null until known, then the section sizes stand in.
 */
export interface LocatorBridge {
  sectionChars?(): readonly number[] | null;
  cfiFromRange?(sectionIndex: number, range: Range): string | null;
  parseCfi?(cfi: string): { sectionIndex: number; toRange(doc: Document): Range | null } | null;
  globalCharOffset?(sectionIndex: number, charOffset: number): number | null;
  fromGlobalCharOffset?(
    globalCharOffset: number,
  ): { sectionIndex: number; charOffset: number } | null;
  /** Where the contents enter a section: they decide which chapter a picture belongs to. */
  contentsAnchors?(sectionIndex: number): readonly ContentsAnchor[];
}

export interface Anchor {
  index: number;
  /** Live range at the first visible character or picture; null when the section is not mounted. */
  range: Range | null;
  /** Section char offset of `range`, once known: finds the place again in a reloaded document. */
  charOffset?: number;
  /** Viewport offset (px from the scroller top) of the anchor line. */
  viewportY: number;
  /** Fallback: position of the viewport top inside the section content, 0..1. */
  fraction: number;
}

/** Where a placement puts things (FlowRenderer.#navigate). */
export interface PlaceAt {
  /** Track y of the section document. */
  contentTop: number;
  /** scrollTop that shows the start of the section (SlotLayout.startY). */
  startY: number;
  /** Space to keep above a target inside the section: a jump clears the top bar, a restore has none. */
  lead: number;
}

/**
 * scrollTop for a target, once its section is mounted, and the text or picture it points at.
 * A plain number is the track y of a section without margins or lead (paged flow).
 */
export type Placement = (
  frame: SectionFrame,
  at: PlaceAt | number,
) => { y: number; range: Range | null } | null;

export function captureAnchor(slots: FlowSlots, style: CompiledStyle): Anchor {
  if (slots.layout.count === 0) return { index: 0, range: null, viewportY: 0, fraction: 0 };
  const st = slots.scroller.scrollTop;
  const lh = style.lineHeightPx;
  const index = slots.layout.indexAt(st + 0.5 * lh);
  const top = slots.layout.contentTop(index);
  const fraction = clamp((st - top) / Math.max(1, slots.layout.contentHeight(index)), 0, 1);
  const f = slots.frameAt(index);
  const text = f?.text();
  if (!f?.doc || !text) return { index, range: null, viewportY: 0, fraction };
  const docY = Math.max(0, st - top);
  let range = firstVisibleRange(f.doc, text, docY, lh);
  let y = rangeTop(range);
  // The first text is well below the top: a picture there is what the reader is looking at. At the
  // start of the section even a small ornament before the text is. Otherwise what starts closest to
  // the top is: going by the last bit of a tall picture would put the reader back to its beginning.
  const atStart = st <= top;
  if (y === null || y > docY + 1.5 * lh || atStart) {
    const textY = y ?? Infinity;
    const first = range;
    let away = textY - docY;
    let picture: Element | null = null;
    for (const el of mediaOf(f.doc)) {
      if (atStart && sideOf(first, el) < 0) {
        picture = el;
        break;
      }
      const r = el.getBoundingClientRect();
      const d = Math.abs(r.top - docY);
      if (r.bottom <= docY + 0.5 * lh || r.top >= textY || d >= away) continue;
      picture = el;
      away = d;
    }
    if (picture) {
      range = rangeBefore(picture);
      y = picture.getBoundingClientRect().top;
    }
  }
  return { index, range, viewportY: y === null ? 0 : top + y - st, fraction };
}

/** scrollTop that puts the anchor back at its viewport offset; `exact` = text-level, not fraction. */
export function restoreTarget(slots: FlowSlots, a: Anchor): { scrollTop: number; exact: boolean } {
  const top = slots.layout.contentTop(a.index);
  const f = slots.frameAt(a.index);
  // The range is only valid if the section was not remounted (new document) since capture.
  let range = a.range !== null && !!f?.doc && a.range.startContainer.ownerDocument === f.doc ? a.range : null;
  const text = range ? null : f?.text();
  if (f?.doc && text?.total && a.charOffset !== undefined) a.range = range = rangeAtOffset(f.doc, text, a.charOffset);
  const y = range ? rangeTop(range) : null;
  if (y !== null) return { scrollTop: top + y - a.viewportY, exact: true };
  return { scrollTop: top + a.fraction * slots.layout.contentHeight(a.index), exact: false };
}

export function textAnchorOf(a: Anchor): TextAnchor | null {
  if (!a.range) return null;
  const top = rangeTop(a.range);
  return top === null ? null : { index: a.index, range: a.range, docY: top };
}

/** CFI of the first text or picture of the view; null where it is not known. */
export function anchorCfi(a: Anchor, bridge?: LocatorBridge): string | null {
  return a.range && (bridge?.cfiFromRange?.(a.index, a.range) ?? null);
}

/** Text length per section, once the bridge knows it for this book. */
function knownChars(sizes: ArrayLike<number>, bridge?: LocatorBridge): readonly number[] | null {
  const chars = bridge?.sectionChars?.();
  return chars && chars.length === sizes.length ? chars : null;
}

/** Weights of Locator.progress: from the bridge's section chars once known, else the section sizes. */
export function progressWeights(sizes: ArrayLike<number>, bridge?: LocatorBridge): ArrayLike<number> {
  const chars = knownChars(sizes, bridge);
  return chars ? sectionWeights(chars) : sizes;
}

/**
 * The one place a Locator (and its progress) is made (N2). `atEnd`: the view shows the end of the
 * book, so progress is 1 whatever character is first on screen (N1), and never 1 anywhere else. An
 * end without text names no picture either (cfi), see isBookEnd. Without a live range (section
 * not mounted) the offset is estimated from the anchor fraction when the section chars are known;
 * such a locator has no cfi and no snippet (locatorAttempts restores it by position).
 * `slots` only needs `frameAt` (FlowSlots, PagedFrames).
 */
export function locatorOf(
  slots: Pick<FlowSlots, 'frameAt'>,
  a: Anchor,
  sizes: ArrayLike<number>,
  bridge: LocatorBridge | undefined,
  atEnd: boolean,
): Locator {
  const text = slots.frameAt(a.index)?.text();
  const chars = knownChars(sizes, bridge);
  let charOffset = 0;
  let snippet = '';
  let cfi: string | null = null;
  let fraction = a.fraction;
  if (a.range && text) {
    const offset = (a.charOffset = offsetOfBoundary(text, a.range.startContainer, a.range.startOffset));
    snippet = snippetAt(text, offset);
    charOffset = pictureOffset(a.range, offset, text, () => bridge?.contentsAnchors?.(a.index) ?? []);
    // In a section that counts as empty (a picture) the white space passed says nothing.
    fraction = text.total > 0 && chars?.[a.index] !== 0 ? charOffset / text.total : 0;
    cfi = anchorCfi(a, bridge);
  } else if (chars) {
    charOffset = Math.round(fraction * Math.max(0, chars[a.index] ?? 0));
  }
  return {
    sectionIndex: a.index,
    cfi: atEnd && !snippet ? null : cfi,
    charOffset,
    globalCharOffset: bridge?.globalCharOffset?.(a.index, charOffset) ?? null,
    progress: atEnd ? 1 : beforeEnd(bookProgress(progressWeights(sizes, bridge), a.index, fraction)),
    snippet,
  };
}

/**
 * The other half of N1 (G-PM2): progress 1 is only ever made at the end of the book (locatorOf), so
 * a locator with progress 1 is restored as the end of the book, never as "this line at the top"
 * (which can land a part line short of the bottom and read 99%). Older versions also saved a 1 for
 * every picture after the last text of the book: a CFI with no text after it is such a picture.
 */
export function isBookEnd(loc: Pick<Locator, 'progress' | 'cfi' | 'snippet'>): boolean {
  return loc.progress >= 1 && (!loc.cfi || !!loc.snippet);
}

/** A stored place whose progress of 1 is not the end (isBookEnd) gets one below it. */
export function withoutFalseEnd(loc: Locator): Locator {
  return loc.progress >= 1 && !isBookEnd(loc) ? { ...loc, progress: beforeEnd(1) } : loc;
}

/** Scroll positions within this of the bottom are the bottom (fractional device-pixel scrollTop). */
export const END_TOLERANCE_PX = 1;

/**
 * scrollTop for a reading position. It is what was at the top of the view (captureAnchor names the
 * picture itself when one was there), so exactly that goes to the top. The very first text or
 * picture of a section stands for the section start, with its margins.
 */
function placeRange(doc: Document, text: SectionText, range: Range, to: PlaceAt | number): { y: number; range: Range } | null {
  const at = placeAt(to);
  const y = mediaAt(range)?.getBoundingClientRect().top ?? rangeTop(range);
  if (y === null) return null;
  return { y: nothingBefore(doc, text, range) ? at.startY : at.contentTop + y - at.lead, range };
}

/** The start of a section, whatever it opens with. */
function placeStart(doc: Document, text: SectionText, to: PlaceAt | number): { y: number; range: Range | null } {
  return { y: placeAt(to).startY, range: firstContentFrom(doc, text, rangeBefore(doc.body ?? doc.documentElement)) };
}

const placeAt = (to: PlaceAt | number): PlaceAt =>
  typeof to === 'number' ? { contentTop: to, startY: to, lead: 0 } : to;

/**
 * Place a char offset at the top; a snippet re-anchors to the nearest matching text. Offset 0
 * without a snippet names no text: it is the start of the section.
 */
export function offsetPlacement(offset: number, snippet: string): Placement {
  return (f, at) => {
    const text = f.text();
    if (!f.doc || !text) return null;
    if (offset <= 0 && !snippet) return placeStart(f.doc, text, at);
    let off = clamp(Math.floor(offset), 0, text.total);
    if (snippet) {
      const found = findNearestSnippet(sectionString(text), snippet, off);
      if (found >= 0) off = found;
    }
    const range = rangeAtOffset(f.doc, text, inkOffset(text, off));
    return placeRange(f.doc, text, range, at) ?? { y: placeAt(at).contentTop, range };
  };
}

/** foliate-js anchors may also return 0 ("section start"); every falsy value means section start. */
export function hrefPlacement(r: ResolvedHref): Placement {
  return (f, to) => {
    const at = placeAt(to);
    const text = f.text();
    const t = f.doc && r.anchor ? r.anchor(f.doc) : null;
    if (!f.doc || !text) return { y: at.startY, range: null };
    if (!t) return placeStart(f.doc, text, at);
    // A target inside a picture (part of a drawing) stands for the whole picture.
    const start = 'nodeType' in t ? rangeBefore(mediaOf(f.doc).find((el) => el.contains(t)) ?? t) : t;
    // The reading position is the target itself, although the view starts a little above it.
    const range = firstContentFrom(f.doc, text, start);
    if (nothingBefore(f.doc, text, start)) return { y: at.startY, range };
    return { y: at.contentTop + (targetTop(t) ?? 0) - at.lead, range };
  };
}

/**
 * TXT prioritizes globalCharOffset across chapter changes. EPUB keeps CFI → local → progress.
 * Each attempt returns [sectionIndex, placement].
 */
export function locatorAttempts(
  loc: Locator,
  sizes: ArrayLike<number>,
  bridge?: LocatorBridge,
): Array<() => [number, Placement] | null> {
  const global =
    loc.globalCharOffset !== null ? bridge?.fromGlobalCharOffset?.(loc.globalCharOffset) : null;
  const attempts: Array<() => [number, Placement] | null> = [
    // TXT positions survive chapter re-detection: the old section index can still be valid
    // while pointing at an entirely different part of the book. EPUB has no global bridge.
    () => {
      const parsed = loc.cfi ? bridge?.parseCfi?.(loc.cfi) : null;
      if (!parsed) return null;
      return [
        parsed.sectionIndex,
        (f, at) => {
          const range = f.doc ? parsed.toRange(f.doc) : null;
          const text = f.text();
          return f.doc && range && text ? placeRange(f.doc, text, range, at) : null;
        },
      ];
    },
    () => [loc.sectionIndex, offsetPlacement(loc.charOffset, loc.snippet)],
    () => {
      const g =
        loc.globalCharOffset !== null ? bridge?.fromGlobalCharOffset?.(loc.globalCharOffset) : null;
      return g ? [g.sectionIndex, offsetPlacement(g.charOffset, loc.snippet)] : null;
    },
    () => {
      const p = locateProgress(progressWeights(sizes, bridge), loc.progress);
      return [
        p.index,
        (f, at) => offsetPlacement(Math.round(p.fraction * (f.text()?.total ?? 0)), '')(f, at),
      ];
    },
  ];
  // No text evidence (no cfi, snippet or offset: a fraction of the book, or a section that was not
  // mounted or could not be displayed): the book position says how far into its section it is. Only
  // there: a chapter that cannot be displayed measures as empty, so its progress names a neighbour.
  if (!loc.cfi && !loc.snippet && loc.charOffset === 0) {
    const { index } = locateProgress(progressWeights(sizes, bridge), loc.progress);
    if (index === loc.sectionIndex) attempts.unshift(attempts.pop()!);
  }
  if (global)
    attempts.unshift(() => [global.sectionIndex, offsetPlacement(global.charOffset, loc.snippet)]);
  return attempts;
}
