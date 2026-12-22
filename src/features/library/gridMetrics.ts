/** Sizes the virtual list computes with; BookItems.module.css and LibraryView.module.css draw them. */
export const GAP = 8;
export const CARD_PAD = 12; // --card-pad
export const ROW = 56;
/** Columns fill the width; a card is its cover (2:3) and a fixed block of text (BookItems.module.css). */
export function gridMetrics(width: number): { columns: number; height: number; stride: number } {
  const least = width < 700 ? 136 : width < 1800 ? 160 : 184;
  const columns = Math.max(2, Math.floor((width + GAP) / (least + GAP)));
  const card = (width - GAP * (columns - 1)) / columns;
  const height = Math.round((card - 2 * CARD_PAD) * 1.5) + 2 * CARD_PAD + 8 + 40 + 16 + 20;
  return { columns, height, stride: height + GAP };
}
