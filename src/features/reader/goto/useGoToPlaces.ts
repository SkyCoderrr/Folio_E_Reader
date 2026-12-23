import { useMemo } from 'react';
import type { BookmarkRowData } from '../../toc/TocSidebar';
import type { ReaderSession, ReaderState } from '../session/ReaderSession';
import type { GoToPlaces } from './GoToForm';

/** What the "Go to" field needs of the open book. */
export function useGoToPlaces(
  session: ReaderSession | null,
  state: ReaderState | null,
  bookmarks: readonly BookmarkRowData[],
): GoToPlaces | null {
  const toc = state?.toc;
  const spans = state?.spans;
  const measured = !state?.measuring;
  const current = state?.reading.unsure ? undefined : (state?.reading.currentKey ?? null);
  return useMemo(
    () =>
      session && toc && spans
        ? {
            toc,
            spans,
            current,
            measured,
            bookmarks,
            entryAt: session.entryAtProgress,
            onEntry: session.navigateHref,
            onBookmark: session.openBookmark,
            onSearch: (text) => session.panels.openSearch(false, text),
          }
        : null,
    [session, toc, spans, current, measured, bookmarks],
  );
}
