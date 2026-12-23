import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { BackButton } from '../../ui/BackButton';
import { TitleBar } from '../../ui/TitleBar';
import styles from './StatsPage.module.css';

/** The screen around the stats: the same title bar while they load, fail or show. */
export function StatsFrame({
  page: given,
  onBack,
  children,
}: {
  /** The part that scrolls. */
  page?: RefObject<HTMLElement | null>;
  onBack?: () => void;
  children: ReactNode;
}) {
  const own = useRef<HTMLElement>(null);
  const page = given ?? own;
  // The button that opened the screen is gone. The page, not Back: the arrow and page keys scroll it
  // at once, and there is no focus ring or tooltip.
  useEffect(() => page.current?.focus({ preventScroll: true }), [page]);
  return (
    <div className={styles.screen}>
      <TitleBar
        title={
          <h1 id="stats-title" className={styles.titleBarText}>
            Reading stats
          </h1>
        }
        leading={<BackButton onClick={onBack} />}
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
