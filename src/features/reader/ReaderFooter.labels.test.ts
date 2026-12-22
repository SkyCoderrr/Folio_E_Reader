import { describe, expect, it } from 'vitest';
import { sectionChapterLabels } from './ReaderFooter.labels';

describe('sectionChapterLabels', () => {
  const index: Record<string, number> = {
    'a.xhtml': 1,
    'b.xhtml': 3,
    'b.xhtml#x': 3,
    'c.xhtml': 4,
  };
  const source = {
    sections: Array.from({ length: 6 }, (_, i) => ({ id: String(i) })),
    toc: [
      { label: 'One', href: 'a.xhtml' },
      { label: 'Two', href: 'b.xhtml', subitems: [{ label: 'Two-x', href: 'b.xhtml#x' }] },
      { label: 'Three', href: 'c.xhtml' },
      { label: 'Missing', href: 'zzz.xhtml' },
    ],
    resolveHref: (href: string) =>
      index[href] === undefined ? null : { index: index[href]!, anchor: () => null },
  };

  it('carries the last chapter forward and leaves front matter unlabeled', () => {
    expect(sectionChapterLabels(source as never)).toEqual([
      null,
      'One',
      'One',
      'Two',
      'Three',
      'Three',
    ]);
  });
});
