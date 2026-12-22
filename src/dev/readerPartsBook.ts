/** A small in-memory book for #reader-parts: notes in every common markup, links, pictures. */
import type { BookSource, TocItem } from '../engine/book/BookSource';

const MAP = `<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="1800" viewBox="0 0 3000 1800" font-family="serif">
<rect width="3000" height="1800" fill="rgb(239 231 210)"/>
${Array.from({ length: 14 }, (_, i) => `<path d="M0 ${120 * i + 60} C 700 ${120 * i - 90}, 1500 ${120 * i + 260}, 3000 ${120 * i}" fill="none" stroke="rgb(180 160 120)" stroke-width="3"/>`).join('')}
<path d="M300 1500 C 800 900, 1300 1300, 1700 700 S 2500 500, 2850 180" fill="none" stroke="rgb(70 110 150)" stroke-width="22"/>
${['Hertford', 'Meryton', 'Longbourn', 'Netherfield', 'Rosings', 'Lambton', 'Pemberley', 'Matlock'].map((n, i) => `<circle cx="${320 + i * 330}" cy="${1420 - ((i * 7) % 5) * 230}" r="14" fill="rgb(120 40 30)"/><text x="${345 + i * 330}" y="${1410 - ((i * 7) % 5) * 230}" font-size="34" fill="rgb(50 40 30)">${n}</text>`).join('')}
<text x="1500" y="1730" text-anchor="middle" font-size="60" fill="rgb(50 40 30)">A map of the journey, drawn for this demo</text></svg>`;

const long =
  'It was a long walk, and the road was dusty; yet nobody complained, for the evening was mild. ';
const SECTIONS: [id: string, title: string, body: string][] = [
  [
    'one.xhtml',
    'Chapter 1. Setting out',
    `<h1>Chapter 1. Setting out</h1>
<p id="p1">The party left at dawn<a epub:type="noteref" href="notes.xhtml#n1">1</a> and reached the river by noon. ${long}</p>
<p id="p2">Nobody had read the guide book<sup><a id="r2" href="notes.xhtml#n2">2</a></sup>, which was a pity. ${long.repeat(3)}</p>
<p id="p3">The third kind is bracketed <a id="r3" href="notes.xhtml#n3">[3]</a> and quite long. ${long}</p>
<figure><img src="MAP" alt="Map of the journey"/><figcaption>The route</figcaption></figure>
<p>More about the area is at <a href="https://www.example.com/places/hertfordshire/walks?season=summer&amp;ref=a-very-long-reference-that-does-not-fit-on-one-line-of-the-dialog-0123456789">this website</a>, or write to <a href="mailto:editor@example.com">the editor</a>. This <a href="file:///C:/secret.txt">local link</a> is refused. See also <a href="two.xhtml#b">the second chapter</a>.</p>
<p>${long.repeat(6)}</p>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60" width="240" height="120" role="img" aria-label="A small diagram"><rect x="4" y="4" width="50" height="50" fill="none" stroke="currentColor"/><circle cx="90" cy="30" r="24" fill="none" stroke="currentColor"/><path d="M54 29 H66" stroke="currentColor"/></svg>
<p>${long.repeat(8)}</p>`,
  ],
  [
    'two.xhtml',
    'Chapter 2. Café society',
    `<h1>Chapter 2. Café society</h1><p id="b">The Ca<i>f</i>é stood by the bridge. A café, a CAFÉ, a cafe<span>\u0301</span>: all the same place. ${long.repeat(10)}</p>`,
  ],
  [
    'three.xhtml',
    '第三章 花果山',
    `<h1>第三章 花果山</h1><p lang="zh">那座山正当顶上，有一块仙石<a epub:type="noteref" href="notes.xhtml#n4">〔四〕</a>。其石有三丈六尺五寸高，有二丈四尺围圆。<ruby>猴<rt>hóu</rt>王<rt>wáng</rt></ruby>在此。${'山高水长，风清月白。'.repeat(60)}</p>`,
  ],
  [
    'notes.xhtml',
    'Notes',
    `<h1>Notes</h1><aside id="n1" epub:type="footnote"><p>Dawn was at <em>four</em> in the morning. <a href="one.xhtml#p1" epub:type="backlink">↩</a></p></aside>
<ol start="2"><li id="n2">The <i>Guide to the Lakes</i>, third edition; see <a href="https://example.com/lakes">an online copy</a>. <a href="one.xhtml#r2">↩</a></li></ol>
<div class="footnote" id="n3"><p><a href="one.xhtml#r3">[3]</a> ${long.repeat(4)}</p><p>${long.repeat(4)}</p><blockquote><p>And so they went on, over the hill.</p></blockquote></div>
<p id="n4" lang="zh">〔四〕 仙石：传说中天地灵气所生之石。</p><p>${long.repeat(12)}</p>`,
  ],
];

export function demoBook(): BookSource {
  const urls: string[] = [];
  const url = (text: string, type: string) => {
    const u = URL.createObjectURL(new Blob([text], { type }));
    urls.push(u);
    return u;
  };
  const map = url(MAP, 'image/svg+xml');
  const markup = (body: string) =>
    `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en"><head><title>Demo</title><style>figure { margin: 1em 0 } a { text-decoration: underline }</style></head><body>${body.replace('MAP', map)}</body></html>`;
  const toc: TocItem[] = SECTIONS.map(([id, label]) => ({ label, href: id }));
  return {
    format: 'epub',
    metadata: { title: 'Reader parts', language: 'en' },
    toc,
    sections: SECTIONS.map(([id, , body]) => ({
      id,
      linear: true,
      size: body.length,
      load: async () => url(markup(body), 'application/xhtml+xml'),
      createDocument: async () =>
        new DOMParser().parseFromString(markup(body), 'application/xhtml+xml'),
      unload: () => undefined,
      resolveHref: (href) => href,
    })),
    resolveHref(href) {
      const [path, id] = href.split('#');
      const index = SECTIONS.findIndex(([s]) => s === path);
      return index < 0 ? null : { index, anchor: (doc) => (id ? doc.getElementById(id) : null) };
    },
    splitTOCHref: (href) => href.split('#', 2) as [string, string?],
    destroy: () => urls.forEach((u) => URL.revokeObjectURL(u)),
  };
}
