import { memo, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { bookPercent, wholePercent } from '../toc/bookPercent';
import styles from './ReaderScrubber.module.css';

export interface ReaderScrubberProps {
  /** 0..1 over the whole book. */
  progress: number;
  /** Chapter starts, 0..1 (places.chapterTicks). */
  ticks: readonly number[];
  chapterAt: (progress: number) => string | null;
  onSeek: (progress: number) => void;
  /** Escape gives the keyboard back to the text. */
  onLeave: () => void;
}

/** Arrow keys move in whole percent; the book follows once they rest. */
const KEY_REST_MS = 350;
/** A seek that lands where the reader already was reports no new position; stop waiting for one. */
const SEEK_WAIT_MS = 1500;
const clamp = (p: number) => Math.min(1, Math.max(0, p));
const at = (p: number) => `${clamp(p) * 100}%`;

/**
 * The book as a line: where the reader is, where chapters start, and what lies under the pointer.
 * Dragging only previews; the book moves when the pointer lets go, so looking around costs nothing.
 */
export const ReaderScrubber = memo(function ReaderScrubber({
  progress,
  ticks,
  chapterAt,
  onSeek,
  onLeave,
}: ReaderScrubberProps) {
  const track = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [keyed, setKeyed] = useState<number | null>(null);
  /** Chosen, but the text is still on its way there: the thumb waits at the target. */
  const [seek, setSeek] = useState<{ to: number; from: number } | null>(null);
  if (seek && seek.from !== progress) setSeek(null);
  useEffect(() => {
    if (!seek) return;
    const t = setTimeout(() => setSeek(null), SEEK_WAIT_MS);
    return () => clearTimeout(t);
  }, [seek]);

  /** Escape gives the choice up and moves the focus; the blur that follows must not commit it. */
  const givenUp = useRef(false);
  const commit = (to: number) => {
    setDrag(null);
    setKeyed(null);
    setHover(null);
    setSeek({ to, from: progress });
    onSeek(to);
  };
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  });
  useEffect(() => {
    if (keyed === null) return;
    const t = setTimeout(() => commitRef.current(keyed), KEY_REST_MS);
    return () => clearTimeout(t);
  }, [keyed]);
  // Escape while dragging lets go without moving; it must not also close a panel behind the drag.
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const cancel = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setDrag(null);
    };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [dragging]);

  const fraction = (e: PointerEvent) => {
    const box = track.current!.getBoundingClientRect();
    return box.width > 0 ? clamp((e.clientX - box.left) / box.width) : 0;
  };
  const value = drag ?? keyed ?? seek?.to ?? progress;
  const preview = drag ?? keyed ?? hover;
  const previewChapter = preview === null ? null : chapterAt(preview);
  const chapter = chapterAt(value);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const percent = wholePercent(value);
    const next: Record<string, number> = {
      ArrowRight: percent + 1,
      ArrowUp: percent + 1,
      ArrowLeft: percent - 1,
      ArrowDown: percent - 1,
      PageUp: percent + 10,
      PageDown: percent - 10,
      Home: 0,
      End: 100,
    };
    if (e.key in next) setKeyed(clamp(next[e.key]! / 100));
    else if (e.key === 'Enter' && keyed !== null) commit(keyed);
    else if (e.key === 'Escape') {
      setKeyed(null);
      givenUp.current = true;
      onLeave();
      givenUp.current = false;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={track}
      className={styles.scrubber}
      data-dragging={dragging || undefined}
      data-previewing={preview !== null || undefined}
      role="slider"
      tabIndex={0}
      aria-label="Position in book"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={wholePercent(value)}
      aria-valuetext={[bookPercent(value), chapter].filter(Boolean).join(', ')}
      onKeyDown={onKeyDown}
      onBlur={() => keyed !== null && !givenUp.current && commit(keyed)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault(); // the text keeps the keyboard: arrows still read after a drag
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setKeyed(null);
        setDrag(fraction(e));
      }}
      onPointerMove={(e) =>
        dragging ? setDrag(fraction(e)) : e.pointerType !== 'touch' && setHover(fraction(e))
      }
      onPointerUp={() => drag !== null && commit(drag)}
      onPointerCancel={() => setDrag(null)}
      onPointerLeave={() => setHover(null)}
    >
      <div className={styles.track}>
        <div className={styles.fill} style={{ width: at(value) }} />
        {ticks.map((t) => (
          <i key={t} className={styles.tick} style={{ left: at(t) }} />
        ))}
      </div>
      {dragging || keyed !== null ? (
        <i className={styles.origin} style={{ left: at(progress) }} />
      ) : null}
      <i className={styles.thumb} style={{ left: at(value) }} />
      {preview !== null ? (
        // Shifted by its own width in proportion, so it never leaves the window at either end.
        <div
          className={styles.preview}
          aria-hidden="true"
          style={{ left: at(preview), transform: `translateX(-${preview * 100}%)` }}
        >
          {previewChapter ? <span className={styles.previewChapter}>{previewChapter}</span> : null}
          <span className={styles.previewPercent}>{bookPercent(preview)}</span>
        </div>
      ) : null}
    </div>
  );
});
