import type { SearchHit } from '../../engine/search';
import type { ScrollRenderer } from '../../engine/renderers/createRenderer';

/** Bars that can cover the text: the reader's title bar and footer, with a line of air. */
const TOP_PX = 64;
const BOTTOM_PX = 56;

/**
 * Brings a match into view. One that can already be read stays where it is; in scroll flow the
 * others land a quarter down the page, clear of the title bar and with the lines before them.
 */
export async function showHit(
  renderer: ScrollRenderer,
  hit: SearchHit,
  surface: Element,
): Promise<void> {
  const rect = renderer.getLocatorRect(hit.locator);
  const box = surface.getBoundingClientRect();
  if (
    rect &&
    (renderer.kind !== 'continuous' ||
      (rect.top >= box.top + TOP_PX && rect.bottom <= box.bottom - BOTTOM_PX))
  )
    return;
  await renderer.goTo(hit.locator);
  if (renderer.kind !== 'continuous') return;
  // Only when it did land at the top: not at the end of the book, nor after a newer jump.
  const top = renderer.getLocatorRect(hit.locator)?.top;
  if (top !== undefined && top < box.top + TOP_PX)
    renderer.scrollBy(-renderer.getViewportHeight() / 4);
}
