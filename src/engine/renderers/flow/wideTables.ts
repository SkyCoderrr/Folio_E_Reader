import { WIDE_ATTR } from './frameCss';

/**
 * Mark the tables that do not fit the column even at their narrowest, so that they scroll sideways
 * in place (flowFrameCss). A table that fits stays an ordinary table: as a block it would lose its
 * centring and its full width. Forces layout, only in documents that have tables.
 */
export function markWideTables(doc: Document): void {
  const tables = doc.getElementsByTagName('table');
  if (!tables.length || !doc.body) return;
  const changes: Array<[Element, boolean]> = [];
  for (const table of tables) {
    if (table.parentElement?.closest('table')) continue; // scrolls with the table around it
    const marked = table.hasAttribute(WIDE_ATTR);
    const room = table.parentElement?.clientWidth || doc.body.clientWidth;
    const wide = marked ? table.scrollWidth > table.clientWidth + 1 : table.offsetWidth > room + 1;
    if (wide !== marked) changes.push([table, wide]);
  }
  for (const [table, wide] of changes) table.toggleAttribute(WIDE_ATTR, wide);
}
