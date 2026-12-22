import { useEffect, useRef, type ReactNode } from 'react';
import { IconButton } from '../../ui/IconButton';
import { ArrowLeftIcon } from '../../ui/icons';
import { TitleBar } from '../../ui/TitleBar';
import styles from './StatsPage.module.css';

/** The screen around the stats: the same title bar while they load, fail or show. */
export function StatsFrame({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that opened the screen is gone. The heading, not Back: no focus ring or tooltip.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <div className={styles.screen}>
      <TitleBar
        title={
          <h1 ref={heading} tabIndex={-1} className={styles.titleBarText} data-stats-heading>
            Reading stats
          </h1>
        }
        leading={
          <IconButton label="Back to library" align="start" onClick={onBack}>
            <ArrowLeftIcon />
          </IconButton>
        }
      />
      <main className={styles.page}>
        <div className={styles.content}>{children}</div>
      </main>
    </div>
  );
}
