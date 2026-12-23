import { useEffect, useMemo, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { BookRecord, StatsQueryResult } from '@contract/types';
import { toast } from 'sonner';
import { invoke } from '../ipc/commands';
import { errorCopy } from '../ipc/errorCopy';
import { ImportReportDialog } from '../features/library/ImportReportDialog';
import { LibraryView } from '../features/library/LibraryView';
import { isFinished } from '../features/library/libraryModel';
import { useSlowOpening } from '../features/library/useSlowOpening';
import { OpenProblemDialog } from '../features/library/OpenProblemDialog';
import { RemoveBooksDialog } from '../features/library/RemoveBooksDialog';
import { noteEditor } from '../features/notes/noteEditor';
import { TxtSettingsDialogs, type TxtSettingsTarget } from '../features/txt/TxtSettingsDialogs';
import { useLibrary } from '../state/libraryStore';
import { openBook, openScreen, openSettings } from '../state/navigation';
import { useSettings } from '../state/settingsStore';
import { statsRange, timeLeftByBook } from './statsModel';

const report = (e: unknown) => {
  console.warn(e);
  toast.error(errorCopy(e)); // #10: user copy, never the backend message
};
const coverUrl = (book: BookRecord) => (book.coverPath ? convertFileSrc(book.coverPath) : null);
const refresh = () => void useLibrary.getState().refresh().catch(report);
const addBooks = () => void useLibrary.getState().pickAndImport().catch(report);
const remove = (ids: string[]) =>
  void useLibrary
    .getState()
    .remove(ids)
    .then(() => {
      const kept = new Set(useLibrary.getState().books.map((b) => b.id));
      noteEditor.forget(ids.filter((id) => !kept.has(id)));
    })
    .catch(report);
const open = (id: string) => void openBook(id);
const openStats = () => openScreen({ kind: 'stats' });
const openNotes = (bookId: string | null) => openScreen({ kind: 'notes', bookId });
const setFinished = (ids: string[], finished: boolean) =>
  void useLibrary.getState().setFinished(ids, finished).catch(report);

/** The library view on the library store. */
export function LibraryScreen() {
  const library = useLibrary();
  const { books } = library;
  const opening = useSlowOpening();
  const statsEnabled = useSettings((s) => s.settings.stats.enabled);
  const [stats, setStats] = useState<StatsQueryResult | null>(null);
  const [txtTarget, setTxtTarget] = useState<TxtSettingsTarget | null>(null);
  useEffect(refresh, []);
  // The drive is plugged in, and then the user comes back to Folio.
  const offline = library.info?.libraryOffline;
  useEffect(() => {
    if (!offline) return;
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [offline]);
  // Reading happens elsewhere, so the numbers cannot change while the library is on screen.
  useEffect(() => {
    if (!statsEnabled) return;
    let disposed = false;
    void invoke('stats_query', statsRange())
      .then((result) => {
        if (!disposed) setStats(result);
      })
      .catch(report);
    return () => {
      disposed = true;
    };
  }, [statsEnabled]);
  const timeLeft = useMemo(
    () =>
      stats && statsEnabled
        ? timeLeftByBook(
            stats,
            books.filter((b) => !isFinished(b)),
          )
        : {},
    [stats, statsEnabled, books],
  );
  return (
    <>
      <LibraryView
        libraryOffline={offline}
        opening={opening?.bookId}
        status={library.status}
        problem={errorCopy(library.loadError)}
        onRetry={refresh}
        onStats={openStats}
        onNotes={openNotes}
        onSettings={openSettings}
        books={books}
        timeLeftMs={timeLeft}
        view={library.view}
        sort={library.sort}
        sortDir={library.sortDir}
        columnSort={library.columnSort}
        filter={library.filter}
        formatFilter={library.formatFilter}
        query={library.query}
        selection={library.selection}
        reveal={library.reveal}
        onRevealed={() => useLibrary.setState({ reveal: null })}
        scrollTop={library.scrollTop}
        importing={library.importing}
        coverUrl={coverUrl}
        onViewChange={library.setView}
        onSortChange={library.setSort}
        onColumnSortChange={library.setColumnSort}
        onFilterChange={library.setFilter}
        onFormatFilterChange={library.setFormatFilter}
        onQueryChange={library.setQuery}
        onSelectionChange={library.setSelection}
        onLeave={(scrollTop) => useLibrary.setState({ scrollTop })}
        onEncoding={(bookId) => setTxtTarget({ bookId, mode: 'encoding' })}
        onChapterDetection={(bookId) => setTxtTarget({ bookId, mode: 'chapters' })}
        onOpen={open}
        onRemove={remove}
        onSetFinished={setFinished}
        onAddBooks={addBooks}
      />
      {txtTarget && (
        <TxtSettingsDialogs
          key={txtTarget.bookId}
          target={txtTarget}
          onClose={() => setTxtTarget(null)}
        />
      )}
    </>
  );
}

/** What the library has to say on any screen: files that were not added, a book that did not open. */
export function LibraryDialogs() {
  const importReport = useLibrary((s) => s.importReport);
  const problem = useLibrary((s) => s.openProblem);
  const [removing, setRemoving] = useState<BookRecord | null>(null);
  return (
    <>
      {importReport && (
        <ImportReportDialog
          report={importReport}
          onClose={() => useLibrary.setState({ importReport: null })}
        />
      )}
      {problem && (
        <OpenProblemDialog
          {...problem}
          onClose={() => useLibrary.setState({ openProblem: null })}
          onRetry={() => void openBook(problem.book.id, problem.noteId)}
          onAddAgain={addBooks}
          onRemove={() => setRemoving(problem.book)}
        />
      )}
      {removing && (
        <RemoveBooksDialog books={[removing]} onClose={() => setRemoving(null)} onRemove={remove} />
      )}
    </>
  );
}
