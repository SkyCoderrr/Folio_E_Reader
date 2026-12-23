import { useMemo, useState, useSyncExternalStore } from 'react';
import type { SearchHit } from '../../engine/search';
import { useLast } from '../reader-parts/useLast';
import { ReaderContextMenu } from '../reader-parts/ReaderContextMenu';
import { hitActions } from '../passages/passageActions';
import type { BookSearch } from '../search/searchController';
import { SearchPanel } from '../search/SearchPanel';
import type { ReaderSession } from './session/ReaderSession';

export interface SearchTabProps {
  session: ReaderSession;
  search: BookSearch;
  focusStamp: number;
}

/** The sidebar's Search tab. It follows the search itself, so its progress does not redraw the reader. */
export function SearchTab({ session, search, focusStamp }: SearchTabProps) {
  const state = useSyncExternalStore(search.subscribe, search.getState);
  const { onCopy, onKeep } = useMemo(() => hitActions(session), [session]);
  const [menu, setMenu] = useState<{ hit: SearchHit; x: number; y: number; row: HTMLElement } | null>(null);
  const asked = useLast(menu);
  return (
    <>
      <SearchPanel
        state={state}
        focusStamp={focusStamp}
        onQueryChange={session.setSearchQuery}
        onOpen={session.openHit}
        onStep={session.stepSearch}
        onRetry={search.retry}
        onShowMore={search.showMore}
        onScopeChange={session.setSearchScope}
        onKeep={onKeep}
        onHitMenu={(hit, at, row) => setMenu({ hit, ...at, row })}
        onClose={() => session.panels.close(true)}
      />
      <ReaderContextMenu
        at={menu}
        items={
          asked
            ? [
                { label: 'Go to passage', onSelect: () => session.openHit(asked.hit) },
                { label: 'Copy with source', onSelect: () => void onCopy(asked.hit) },
                { label: 'Keep beside the page', onSelect: () => void onKeep(asked.hit) },
              ]
            : []
        }
        onClose={() => setMenu(null)}
        focusHome={() => asked?.row ?? null}
      />
    </>
  );
}
