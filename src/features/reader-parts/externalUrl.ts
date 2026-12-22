/**
 * What a link in a book leads to outside Folio. Mirrors the checks of `open_external_url`
 * (contract/commands.md), so the dialog can say why a link cannot be opened instead of failing.
 */
export interface ExternalUrl {
  /** The address as written in the book, or normalized when it opens. */
  url: string;
  /** 'missing': a link into the book that leads nowhere. */
  kind: 'web' | 'mail' | 'blocked' | 'missing';
  /** Site or mail address the link really goes to; punycode for look-alike letters. */
  destination: string;
}

const MAX_LENGTH = 2048;
const SCHEME = /^(?!blob:)[a-z][a-z\d+.-]*:/i;

/** The address of a link that leads out of the book (browsers trim it too), else null. */
export function outsideUrl(href: string): string | null {
  const url = href.trim();
  if (url.startsWith('//')) return `https:${url}`;
  return SCHEME.test(url) ? url : null;
}

export function parseExternalUrl(raw: string): ExternalUrl {
  const url = raw.trim();
  const blocked: ExternalUrl = { url, kind: 'blocked', destination: '' };
  if (url && !SCHEME.test(url)) return { ...blocked, kind: 'missing' };
  // eslint-disable-next-line no-control-regex -- these are exactly what is refused
  if (!url || url.length > MAX_LENGTH || /[\u0000-\u001f\u007f-\u009f\\]/.test(url)) return blocked;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return blocked;
  }
  if (parsed.href.length > MAX_LENGTH) return blocked;
  if (parsed.protocol === 'mailto:') {
    let to: string;
    try {
      to = decodeURIComponent(parsed.pathname);
    } catch {
      return blocked;
    }
    const attaches = [...parsed.searchParams.keys()].some((k) => /^attach(?:ment)?$/i.test(k));
    return to.includes('@') && !attaches ? { url, kind: 'mail', destination: to } : blocked;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return blocked;
  if (!/^https?:\/\/[^/]/i.test(url) || parsed.username || parsed.password) return blocked;
  return { url, kind: 'web', destination: parsed.host };
}
