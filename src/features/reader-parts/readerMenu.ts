import type { MenuEntry } from '../../ui/Menu';
import { isSearchable } from '../../engine/search';
import type { ReaderContext } from './readerContext';

export interface ReaderMenuActions {
  onCopy: (text: string) => void;
  onSearch: (text: string) => void;
  onViewImage: (image: NonNullable<ReaderContext['image']>) => void;
  /** Copies the address of an external link. */
  onCopyLink: (url: string) => void;
  onToggleBookmark: (context: ReaderContext) => void;
  onContents: () => void;
  onAppearance: () => void;
}
export interface ReaderMenuInfo {
  /** The page already has a bookmark: the entry removes it. */
  bookmarked?: boolean;
  /** Shown beside the entries (current keybindings). */
  shortcuts?: { search?: string; bookmark?: string; contents?: string; appearance?: string };
}

const MAX_SEARCH = 200;
const EXTERNAL = /^(?:https?|mailto):/i;

/** The entries for what was clicked. */
export function readerMenuItems(
  ctx: ReaderContext,
  act: ReaderMenuActions,
  info: ReaderMenuInfo = {},
): MenuEntry[] {
  const keys = info.shortcuts ?? {};
  const items: MenuEntry[] = [];
  const { selection, searchText, image, link } = ctx;
  if (selection)
    items.push({ label: 'Copy', shortcut: 'Ctrl+C', onSelect: () => act.onCopy(selection) });
  // A whole paragraph is copied, not looked up.
  if (isSearchable(searchText) && searchText.length <= MAX_SEARCH)
    items.push({
      label: 'Search in book',
      shortcut: keys.search,
      onSelect: () => act.onSearch(searchText),
    });
  if (image) items.push({ label: 'View picture', onSelect: () => act.onViewImage(image) });
  if (link && EXTERNAL.test(link))
    items.push({ label: 'Copy link address', onSelect: () => act.onCopyLink(link) });
  if (items.length) items.push({ type: 'separator' });
  items.push(
    {
      label: info.bookmarked ? 'Remove bookmark' : 'Add bookmark',
      shortcut: keys.bookmark,
      onSelect: () => act.onToggleBookmark(ctx),
    },
    { type: 'separator' },
    { label: 'Contents', shortcut: keys.contents, onSelect: act.onContents },
    { label: 'Appearance', shortcut: keys.appearance, onSelect: act.onAppearance },
  );
  return items;
}
