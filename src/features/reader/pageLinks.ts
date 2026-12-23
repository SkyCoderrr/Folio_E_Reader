import { hostRect } from '../reader-parts/place';

const LINKS = 'a[href], area[href]';

/** The links that can be seen on the page shown, in the order of the text. */
function linksOnPage(surface: HTMLElement): HTMLElement[] {
  const page = surface.getBoundingClientRect();
  return Array.from(surface.querySelectorAll('iframe')).flatMap((frame) =>
    Array.from(frame.contentDocument?.querySelectorAll<HTMLElement>(LINKS) ?? []).filter((link) => {
      if (!link.getClientRects().length) return false;
      const r = hostRect(link, frame);
      const [x, y] = [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
      return x > page.left && x < page.right && y > page.top && y < page.bottom;
    }),
  );
}

/**
 * The link in the text that the keyboard is on. A link that was clicked, or that has gone from the
 * page since, is not it: there the reader is in the text.
 */
function linkInUse(surface: HTMLElement, links: readonly HTMLElement[]): HTMLElement | null {
  const frame = document.activeElement;
  if (frame?.localName !== 'iframe' || !surface.contains(frame)) return null;
  const link = (frame as HTMLIFrameElement).contentDocument?.activeElement as HTMLElement | null | undefined;
  return link && links.includes(link) && link.matches(':focus-visible') ? link : null;
}

/** Without a scroll: Tab never moves the page. The window first: the focus may be in another frame. */
export function focusStop(stop: HTMLElement): void {
  stop.ownerDocument.defaultView?.focus();
  stop.focus({ preventScroll: true });
}

const STOPS = 'a[href], button, input, select, textarea, [tabindex]';
/**
 * The next stop of Tab, where the way leads into the text, out of it or past it: the browser would go
 * to a link that is out of sight, and move the page to it. Null: the browser knows the way. The text
 * comes last: what follows it on the screen (panels, toolbar, footer), what is before it, its links.
 */
export function stopAcrossText(surface: HTMLElement, back: boolean): HTMLElement | null {
  const links = linksOnPage(surface);
  const link = linkInUse(surface, links);
  const at = link ?? document.activeElement;
  const stops = Array.from(document.querySelectorAll<HTMLElement>(STOPS)).filter(
    (el) =>
      el === at ||
      (el.tabIndex >= 0 &&
        !surface.contains(el) &&
        !el.matches(':disabled') &&
        !el.closest('[inert]') &&
        el.checkVisibility?.({ visibilityProperty: true }) !== false),
  );
  const follows = (el: HTMLElement) =>
    (surface.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const groups = [stops.filter(follows), stops.filter((el) => !follows(el) && !surface.contains(el)), links];
  const ring = groups.flat();
  const inText = !link && (!at || at === document.body || surface.contains(at));
  if (inText) return (back && ring.at(-1)) || null;
  const i = ring.indexOf(at as HTMLElement);
  if (i < 0) return null;
  const to = ring[(i + (back ? -1 : 1) + ring.length) % ring.length]!;
  const group = (el: HTMLElement) => groups.findIndex((g) => g.includes(el));
  return !link && group(to) === group(at as HTMLElement) && to !== (back ? ring.at(-1) : ring[0]) ? null : to;
}
