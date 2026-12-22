import { GoToPosition, type GoToPositionProps } from './GoToPosition';
import { ReaderScrubber } from './ReaderScrubber';
import type { TimeLeft } from './session/timeLeft';
import styles from './ReaderFooter.module.css';

interface Props {
  /** Title of the current chapter; null in front matter. */
  chapter: string | null;
  /** 0..1 over the whole book. */
  progress: number;
  ticks: readonly number[];
  timeLeft: TimeLeft;
  chapterAt: (progress: number) => string | null;
  onSeek: (progress: number) => void;
  goto: Pick<GoToPositionProps, 'open' | 'onOpenChange'>;
  focusHome: () => HTMLElement | null;
  /** Opens the end-of-book panel; offered in the footer once the end is reached. */
  onEnd: () => void;
}

/** Reader footer (PRD 6.7): the progress bar, and under it the chapter, the time left and the percent. */
export function ReaderFooter({
  chapter,
  progress,
  ticks,
  timeLeft,
  chapterAt,
  onSeek,
  goto,
  focusHome,
  onEnd,
}: Props) {
  return (
    <div className={styles.footer}>
      <ReaderScrubber
        progress={progress}
        ticks={ticks}
        chapterAt={chapterAt}
        onSeek={onSeek}
        onLeave={() => focusHome()?.focus({ preventScroll: true })}
      />
      <div className={styles.row}>
        <span className={styles.chapter} data-slot="chapter" title={chapter ?? undefined}>
          {chapter}
        </span>
        <span className={styles.timeLeft} data-slot="time-left">
          {progress >= 1 ? (
            <button type="button" className={styles.end} onClick={onEnd}>
              End of book
            </button>
          ) : (
            <>
              {timeLeft.chapter ? <span>{timeLeft.chapter}</span> : null}
              {timeLeft.book ? <span className={styles.book}>{timeLeft.book}</span> : null}
            </>
          )}
        </span>
        <GoToPosition
          progress={progress}
          chapterAt={chapterAt}
          onGo={onSeek}
          focusHome={focusHome}
          {...goto}
        />
      </div>
    </div>
  );
}
