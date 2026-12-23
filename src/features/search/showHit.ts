import type { Locator } from '@contract/types';
import { READER_BAR_PX, READER_FOOTER_PX } from '../../engine/renderers/bars';
import type { ScrollRenderer } from '../../engine/renderers/createRenderer';

/** A match, or any other place in the text. */
type Target = { locator: Locator };

/** Bars that can cover the text: the reader's title bar and footer, with a line of air. */
const TOP_PX = READER_BAR_PX + 24;
const BOTTOM_PX = READER_FOOTER_PX + 8;

/** The match can be read where it is: there is nothing to go to. */
export function hitInView(renderer: ScrollRenderer, hit: Target, surface: Element): boolean {
  const rect = renderer.getLocatorRect(hit.locator);
  if (!rect) return false;
  if (renderer.kind !== 'continuous') return true;
  const box = surface.getBoundingClientRect();
  return rect.top >= box.top + TOP_PX && rect.bottom <= box.bottom - BOTTOM_PX;
}

/**
 * Brings a match into view. One that can already be read stays where it is; in scroll flow the
 * others land a quarter down the page, clear of the title bar and with the lines before them.
 */
export async function showHit(
  renderer: ScrollRenderer,
  hit: Target,
  surface: Element,
  signal?: AbortSignal,
): Promise<void> {
  if (hitInView(renderer, hit, surface)) return;
  await renderer.goTo(hit.locator, signal);
  if (signal?.aborted || renderer.kind !== 'continuous') return;
  // Only when it did land at the top, not at the end of the book.
  const top = renderer.getLocatorRect(hit.locator)?.top;
  if (top !== undefined && top < surface.getBoundingClientRect().top + TOP_PX)
    renderer.scrollBy(-renderer.getViewportHeight() / 4);
}
