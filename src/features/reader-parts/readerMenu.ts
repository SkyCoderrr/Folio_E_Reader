import type { MenuEntry } from '../../ui/Menu';
import type { ReaderContext } from './readerContext';
import { selectionItems, type SelectionActions, type SelectionInfo } from './selectionMenu';

export interface ReaderMenuActions extends SelectionActions {
  onViewImage: (image: NonNullable<ReaderContext['image']>) => void;
  /** Copies the address of an external link. */
  onCopyLink: (url: string) => void;
  onToggleBookmark: (context: ReaderContext) => void;
  onContents: () => void;
  onAppearance: () => void;
}
export interface ReaderMenuInfo extends SelectionInfo {
  /** Entries for the highlight that was clicked, where no text is selected. */
  highlightItems?: (context: ReaderContext) => MenuEntry[];
  /** The page already has a bookmark: the entry removes it. */
  bookmarked?: boolean;
  /** Shown beside the entries (current keybindings). */
  shortcuts?: { search?: string; bookmark?: string; contents?: string; appearance?: string };
}

const EXTERNAL = /^(?:https?|mailto):/i;

/** The entries for what was clicked. */
export function readerMenuItems(
  ctx: ReaderContext,
  act: ReaderMenuActions,
  info: ReaderMenuInfo = {},
): MenuEntry[] {
  const keys = info.shortcuts ?? {};
  const items = selectionItems(ctx, act, info);
  if (!ctx.selection) items.push(...(info.highlightItems?.(ctx) ?? []));
  const { image, link } = ctx;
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
