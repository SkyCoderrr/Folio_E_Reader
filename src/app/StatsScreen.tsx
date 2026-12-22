import { useCallback, useEffect, useState } from 'react';
import { StatsFrame } from '../features/stats/StatsFrame';
import { StatsReport } from '../features/stats/StatsPage';
import styles from '../features/stats/StatsPage.module.css';
import { invoke } from '../ipc/commands';
import { errorCopy } from '../ipc/errorCopy';
import { useOverlay } from '../state/overlayStore';
import { useSettings } from '../state/settingsStore';
import { Button } from '../ui/kit';
import { statsModel, statsRange } from './statsModel';

const focusHeading = () =>
  document.querySelector<HTMLElement>('[data-stats-heading]')?.focus({ preventScroll: true });

/** The way in is gone with the screen; the library list (or the book) takes focus, never <body>. */
function returnFocus() {
  requestAnimationFrame(() => {
    if (document.activeElement !== document.body) return;
    document
      .querySelector<HTMLElement>('[data-reading-surface], [role="listbox"]')
      ?.focus({ preventScroll: true });
  });
}

export function StatsScreen({
  onBack,
  onOpenBook,
}: {
  onBack(): void;
  onOpenBook(id: string): void;
}) {
  const [model, setModel] = useState<ReturnType<typeof statsModel>>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const tracking = useSettings((s) => s.settings.stats.enabled);
  const patch = useSettings((s) => s.patch);
  useOverlay('app.stats', 'screen', true, onBack); // Escape, as in Settings
  useEffect(() => returnFocus, []);
  useEffect(() => {
    let disposed = false;
    const today = new Date();
    void Promise.all([
      invoke('stats_query', statsRange(today)),
      invoke('library_list', {}).catch(() => []),
    ])
      .then(([result, library]) => {
        if (!disposed) setModel(statsModel(result, today, library ?? []));
      })
      .catch((e: unknown) => {
        console.warn('Reading stats failed', e);
        if (!disposed) setError(errorCopy(e));
      });
    return () => {
      disposed = true;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    focusHeading(); // the button goes with the message
    setError('');
    setAttempt((n) => n + 1);
  }, []);
  const turnOn = () => {
    focusHeading();
    patch({ stats: { enabled: true } });
  };
  return (
    <StatsFrame onBack={onBack}>
      {model ? (
        <StatsReport
          {...model}
          onOpenBook={onOpenBook}
          emptyHint={tracking ? undefined : 'Turn reading stats on, then open a book and read for a while.'}
          notice={
            tracking ? null : (
              <div className={styles.notice} role="note">
                <p>
                  <strong>Reading stats are off</strong>
                  Time you spend reading now is not recorded.
                </p>
                <Button onClick={turnOn}>Turn on</Button>
              </div>
            )
          }
        />
      ) : error ? (
        <div className={styles.message} role="alert">
          <p className={styles.messageTitle}>Your reading stats didn’t load</p>
          <p className={styles.messageHint}>{error}</p>
          <Button onClick={retry}>Try again</Button>
        </div>
      ) : (
        <div className={styles.message}>
          <p className={styles.loading} role="status">
            Loading reading stats…
          </p>
        </div>
      )}
    </StatsFrame>
  );
}
