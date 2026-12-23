import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSlowOpening } from '../features/library/useSlowOpening';
import { StatsFrame } from '../features/stats/StatsFrame';
import { StatsReport } from '../features/stats/StatsReport';
import styles from '../features/stats/StatsPage.module.css';
import { invoke } from '../ipc/commands';
import { errorCopy } from '../ipc/errorCopy';
import { openBookFrom, type StatsPlace } from '../state/navigation';
import { useSettings } from '../state/settingsStore';
import { Button } from '../ui/kit';
import { returnFocus } from '../ui/returnFocus';
import { statsModel, statsRange } from './statsModel';

const focusPage = () =>
  document.querySelector<HTMLElement>('[data-stats-page]')?.focus({ preventScroll: true });

/** `kept`: how it was when a book was opened from it. */
export function StatsScreen({ kept }: { kept?: StatsPlace }) {
  const page = useRef<HTMLElement>(null);
  const opening = useSlowOpening();
  const [model, setModel] = useState<ReturnType<typeof statsModel>>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const tracking = useSettings((s) => s.settings.stats.enabled);
  const patch = useSettings((s) => s.patch);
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
  const [top] = useState(kept?.top ?? 0);
  const shown = !!model;
  useLayoutEffect(() => {
    if (shown && page.current) page.current.scrollTop = top;
  }, [shown, top]);
  const retry = useCallback(() => {
    focusPage(); // the button goes with the message
    setError('');
    setAttempt((n) => n + 1);
  }, []);
  const turnOn = () => {
    focusPage();
    patch({ stats: { enabled: true } });
  };
  return (
    <StatsFrame page={page}>
      {model ? (
        <StatsReport
          {...model}
          kept={kept}
          opening={opening?.bookId}
          onOpenBook={(bookId, order) => {
            const top = page.current?.scrollTop ?? 0;
            openBookFrom({ kind: 'stats', kept: { order, bookId, top } }, bookId);
          }}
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
