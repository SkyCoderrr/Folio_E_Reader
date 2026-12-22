import { useSyncExternalStore } from 'react';
import type { SearchHit } from '../../engine/search';
import type { SearchController } from '../search/searchController';
import { SearchPanel } from '../search/SearchPanel';

export interface SearchTabProps {
  search: SearchController;
  onOpen: (hit: SearchHit) => void;
  /** Escape in the field: closes the search, whatever other panel is open. */
  onClose: () => void;
  focusStamp: number;
}

/** The sidebar's Search tab. It follows the search itself, so its progress does not redraw the reader. */
export function SearchTab({ search, onOpen, onClose, focusStamp }: SearchTabProps) {
  const state = useSyncExternalStore(search.subscribe, search.getState);
  return (
    <SearchPanel
      state={state}
      focusStamp={focusStamp}
      onQueryChange={search.setQuery}
      onOpen={onOpen}
      onStep={search.step}
      onRetry={search.retry}
      onShowMore={search.showMore}
      onClose={onClose}
    />
  );
}
