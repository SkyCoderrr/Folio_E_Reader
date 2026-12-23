import type { MenuEntry } from '../../ui/Menu';
import { isSearchable } from '../../engine/search';
import type { Passage } from '../passages/passage';
import type { ReaderContext } from './readerContext';

/** What can be done with selected text. An action that is not given has no entry. */
export interface SelectionActions {
  onCopy: (text: string) => void;
  /** The passage with its author, title and chapter. */
  onCopyWithSource?: (passage: Passage, as: 'text' | 'markdown') => void;
  /** Where the words stood before; only for what can be looked up. */
  onEarlier?: (text: string, passage: Passage) => void;
  onKeep?: (passage: Passage) => void;
  onSearch: (text: string) => void;
}
export interface SelectionInfo {
  shortcuts?: { search?: string };
  /** Entries that mark the text (highlight, note). They come after those that copy it. */
  markItems?: (context: ReaderContext, passage: Passage) => MenuEntry[];
}

const MAX_SEARCH = 200;
/** What to look for when these words are selected; null for a whole paragraph: that is copied, not looked up. */
export const searchTerm = (selected: string): string | null =>
  isSearchable(selected) && selected.length <= MAX_SEARCH ? selected : null;

/** The entries for selected text, in their order: copy it, mark it, then look elsewhere for it. */
export function selectionItems(
  context: ReaderContext,
  act: SelectionActions,
  info: SelectionInfo = {},
): MenuEntry[] {
  const { selection, searchText, passage = null } = context;
  if (!selection) return [];
  const { onCopyWithSource, onEarlier, onKeep } = act;
  const term = searchTerm(searchText);
  const items: (MenuEntry | false | null | undefined)[] = [
    { label: 'Copy', shortcut: 'Ctrl+C', onSelect: () => act.onCopy(selection) },
    ...(passage && onCopyWithSource
      ? [
          { label: 'Copy with source', onSelect: () => onCopyWithSource(passage, 'text') },
          { label: 'Copy as Markdown', onSelect: () => onCopyWithSource(passage, 'markdown') },
        ]
      : []),
    ...((passage && info.markItems?.(context, passage)) || []),
    term !== null &&
      passage &&
      onEarlier && { label: 'Earlier mentions', onSelect: () => onEarlier(term, passage) },
    passage && onKeep && { label: 'Keep beside the page', onSelect: () => onKeep(passage) },
    term !== null && {
      label: 'Search in book',
      shortcut: info.shortcuts?.search,
      onSelect: () => act.onSearch(term),
    },
  ];
  return items.filter((item) => !!item);
}
