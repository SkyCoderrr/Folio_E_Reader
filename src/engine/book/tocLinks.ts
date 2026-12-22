import type { TocItem } from './BookSource';

/** An entry as the book has it: a heading over a group of chapters need not be a link (EPUB 3). */
export interface RawTocItem {
  label?: string | null;
  href?: string | null;
  subitems?: RawTocItem[] | null;
}

/**
 * Contents in which every heading leads somewhere: one without a link stands for the first of its
 * entries that has a place in the book, as the headings of most books do by themselves. '' = none has.
 */
export function linkedToc(items: readonly RawTocItem[] | null | undefined, leads: (href: string) => boolean): TocItem[] {
  const firstOf = (entries: readonly TocItem[]): string => {
    for (const e of entries) {
      const href = leads(e.href) ? e.href : firstOf(e.subitems ?? []);
      if (href) return href;
    }
    return '';
  };
  return (items ?? []).map((item) => {
    const subitems = item.subitems ? linkedToc(item.subitems, leads) : null;
    return { ...item, label: item.label ?? '', href: item.href || firstOf(subitems ?? []), subitems };
  });
}
