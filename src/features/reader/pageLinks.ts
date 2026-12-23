import { hostRect } from '../reader-parts/place';

const LINKS = 'a[href], area[href]';

/** The links that can be seen on the page shown, in the order of the text. */
export function linksOnPage(surface: HTMLElement): HTMLElement[] {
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
export function linkInUse(surface: HTMLElement, links: readonly HTMLElement[]): HTMLElement | null {
  const frame = document.activeElement;
  if (frame?.localName !== 'iframe' || !surface.contains(frame)) return null;
  const link = (frame as HTMLIFrameElement).contentDocument?.activeElement as HTMLElement | null | undefined;
  return link && links.includes(link) && link.matches(':focus-visible') ? link : null;
}

/** Without a scroll: Tab never moves the page. */
export function focusLink(link: HTMLElement): void {
  link.ownerDocument.defaultView?.focus();
  link.focus({ preventScroll: true });
}
