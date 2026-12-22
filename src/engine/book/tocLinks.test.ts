import { expect, it } from 'vitest';
import { linkedToc } from './tocLinks';

const leads = (href: string) => href !== '' && href !== 'gone';

it('a heading without a link stands for the first of its entries that has a place in the book', () => {
  const toc = linkedToc(
    [
      { label: 'One', href: 'a' },
      { label: 'Part', href: null, subitems: [
        { label: 'Lost', href: 'gone' },
        { label: 'Book', subitems: [{ label: 'Two', href: 'b' }] },
        { label: 'Three', href: 'c' },
      ] },
      { label: 'Linked part', href: 'gone', subitems: [{ label: 'Four', href: 'd' }] },
      { label: null, href: '', subitems: [{ label: 'Lost too', href: 'gone' }] },
      { label: 'Alone', href: null, subitems: null },
    ],
    leads,
  );
  expect(toc.map((t) => t.href)).toEqual(['a', 'b', 'gone', '', '']);
  expect(toc[1]!.subitems!.map((t) => t.href)).toEqual(['gone', 'b', 'c']);
  expect(toc[3]!.label).toBe('');
  expect(linkedToc(undefined, leads)).toEqual([]);
  expect(linkedToc(null, leads)).toEqual([]);
});
