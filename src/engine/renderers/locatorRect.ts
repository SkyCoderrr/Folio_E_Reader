import type { Locator } from '@contract/types';
import type { LocatorBridge } from './flow/flowAnchor';
import type { SectionFrame } from './flow/sectionFrame';
import { mediaAt, rangeAtOffset } from './flow/sectionText';
import { columnOfBox, type PagedGeometry } from './paged/pagedMath';

/** Browser viewport coordinates, including the iframe's scroll/transform placement. */
export interface LocatorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  marginLeft: number;
}

/** Read mounted frames only: never navigate, mount, or fall back to another section. */
export function locatorViewportRect(
  locator: Locator,
  frameAt: (index: number) => SectionFrame | null,
  viewport: HTMLElement | null,
  bridge?: LocatorBridge,
  /** Paged flow: the columns of the section. */
  columns?: Pick<PagedGeometry, 'pitch' | 'textW'>,
): LocatorRect | null {
  if (!viewport) return null;
  const place = locatorRange(locator, frameAt, bridge);
  if (!place?.range || place.frame.iframe.style.visibility === 'hidden') return null;
  const { frame, range } = place;
  // A non-collapsed character produces a reliable line rectangle in Chromium.
  if (
    range.collapsed &&
    range.startContainer.nodeType === 3 &&
    range.startOffset < (range.startContainer.textContent?.length ?? 0)
  )
    range.setEnd(range.startContainer, range.startOffset + 1);
  const origin = frame.iframe.getBoundingClientRect();
  const clip = viewport.getBoundingClientRect();
  const picture = mediaAt(range); // the position of a view that starts with a picture
  for (const rect of picture ? [picture.getBoundingClientRect()] : Array.from(range.getClientRects())) {
    const box = {
      left: origin.left + rect.left,
      top: origin.top + rect.top,
      right: origin.left + rect.right,
      bottom: origin.top + rect.bottom,
    };
    if (
      rect.height > 0 &&
      box.bottom > clip.top &&
      box.top < clip.bottom &&
      box.right > clip.left &&
      box.left < clip.right
    )
      return {
        ...box,
        marginLeft:
          origin.left +
          (columns ? columnOfBox(rect, columns) * columns.pitch : 0),
      };
  }
  return null;
}

/**
 * Where a locator is in the mounted sections: its frame, and the exact character (null in a section
 * without text). Null when the section is not mounted.
 */
export function locatorRange(
  locator: Locator,
  frameAt: (index: number) => SectionFrame | null,
  bridge?: LocatorBridge,
): { frame: SectionFrame; range: Range | null } | null {
  const global =
    locator.globalCharOffset !== null
      ? bridge?.fromGlobalCharOffset?.(locator.globalCharOffset)
      : null;
  const cfi = !global && locator.cfi ? bridge?.parseCfi?.(locator.cfi) : null;
  const frame = frameAt(global?.sectionIndex ?? cfi?.sectionIndex ?? locator.sectionIndex);
  if (!frame?.ready || !frame.doc) return null;
  const text = frame.text();
  if (!text?.total) return { frame, range: null };
  const offset = global?.charOffset ?? locator.charOffset;
  return { frame, range: cfi?.toRange(frame.doc) ?? rangeAtOffset(frame.doc, text, offset) };
}
