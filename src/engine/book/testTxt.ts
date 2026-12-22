import type { BookSource } from './BookSource';

/**
 * Tests: a TXT divided at the lines that match, as the backend does it (src-tauri/src/txt): each
 * section counts all of its text, while its page leaves out the line ends and the indents. `joined`:
 * the lines under a heading are one paragraph.
 */
export function divideTxt(text: string, heading: RegExp, joined = false): BookSource {
  const parts: { title: string | null; lines: string[]; size: number }[] = [];
  for (const line of text.split(/(?<=\n)/)) {
    const own = line.trim();
    if (heading.test(own)) parts.push({ title: own, lines: [], size: 0 });
    else {
      if (!parts.length) parts.push({ title: 'Preface', lines: [], size: 0 });
      if (own) parts.at(-1)!.lines.push(own);
    }
    parts.at(-1)!.size += line.length;
  }
  const html = parts.map(
    ({ title, lines }) =>
      `<h2>${title}</h2>${(joined ? [lines.join(' ')] : lines).map((l) => `<p>${l}</p>`).join('')}`,
  );
  return {
    format: 'txt',
    metadata: { title: 'T' },
    toc: parts.map(({ title }, i) => ({ label: title ?? '', href: `s${i}` })),
    sections: parts.map(({ size }, i) => ({
      id: `s${i}`,
      linear: true,
      size,
      load: async () => '',
      unload: () => undefined,
      createDocument: async () =>
        new DOMParser().parseFromString(`<html><body>${html[i]}</body></html>`, 'text/html'),
    })),
    resolveHref: (href: string) => ({ index: Number(href.slice(1)), anchor: () => null }),
    splitTOCHref: (href: string) => [href],
    destroy: () => undefined,
  } as unknown as BookSource;
}

/** Words that never come twice, so many characters of them. */
export function filler(chars: number, seed = 1): string {
  let out = '';
  for (let i = seed * 100_000; out.length < chars; i++) out += `w${i} ${i % 12 === 11 ? '\n' : ''}`;
  return out.slice(0, chars).trimEnd();
}
