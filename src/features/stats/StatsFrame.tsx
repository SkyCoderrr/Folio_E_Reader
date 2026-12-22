import { useEffect, useRef, type ReactNode } from 'react';
import { IconButton } from '../../ui/IconButton';
import { ArrowLeftIcon } from '../../ui/icons';
import { TitleBar } from '../../ui/TitleBar';
import styles from './StatsPage.module.css';

/** The screen around the stats: the same title bar while they load, fail or show. */
export function StatsFrame({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  const page = useRef<HTMLElement>(null);
  // The button that opened the screen is gone. The page, not Back: the arrow and page keys scroll it
  // at once, and there is no focus ring or tooltip.
  useEffect(() => page.current?.focus({ preventScroll: true }), []);
  return (
    <div className={styles.screen}>
      <TitleBar
        title={
          <h1 id="stats-title" className={styles.titleBarText}>
            Reading stats
          </h1>
        }
        leading={
          <IconButton label="Back to library" align="start" onClick={onBack}>
            <ArrowLeftIcon />
          </IconButton>
        }
      />
      <main
        ref={page}
        tabIndex={-1}
        className={styles.page}
        aria-labelledby="stats-title"
        data-stats-page
      >
        <div className={styles.content}>{children}</div>
      </main>
    </div>
  );
}
