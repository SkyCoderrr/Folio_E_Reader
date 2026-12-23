import { useState, type CSSProperties, type KeyboardEvent } from 'react';
import { timeTicks } from './chartScale';
import { formatAxisDay, formatLongDay, formatMinutes, formatTimeLeft } from './format';
import type { StatsDayVM } from './StatsReport';
import styles from './ReadingChart.module.css';

const MOVES: Record<string, (i: number, last: number) => number> = {
  ArrowLeft: (i) => i - 1,
  ArrowRight: (i) => i + 1,
  Home: () => 0,
  End: (_, last) => last,
};

/** Reading time per day as columns. One tab stop; the arrow keys move from day to day. */
export function ReadingChart({ days, locale }: { days: StatsDayVM[]; locale?: string }) {
  const last = days.length - 1;
  const [stop, setStop] = useState(last);
  /** The day whose value is shown: under the pointer or with keyboard focus. */
  const [shown, setShown] = useState<number | null>(null);
  const ticks = timeTicks(Math.max(0, ...days.map((d) => d.activeMs)));
  const top = ticks.at(-1)!;
  const dayName = (i: number) => (i === last ? 'Today' : formatLongDay(days[i]!.day, locale));
  const time = (ms: number) => (ms > 0 ? formatTimeLeft(ms) : 'No reading');
  const x = (i: number) => ({ '--x': `${((i + 0.5) / days.length) * 100}%` }) as CSSProperties;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const move = MOVES[e.key];
    if (!move || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    const next = Math.min(last, Math.max(0, move(stop, last)));
    (e.currentTarget.children[next] as HTMLElement).focus();
  };

  return (
    <div className={styles.chart}>
      <div className={styles.ticks} aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>
            {t === 0 ? '0' : formatMinutes(t)}
          </span>
        ))}
      </div>
      <div className={styles.plot}>
        {ticks.map((t) => (
          <div
            key={t}
            className={styles.gridline}
            style={{ bottom: `${(t / top) * 100}%` }}
            aria-hidden="true"
          />
        ))}
        <div
          role="group"
          aria-label="Reading time per day. Use the left and right arrow keys to move between days."
          className={styles.columns}
          onKeyDown={onKeyDown}
          onPointerLeave={() => setShown(null)}
        >
          {days.map((d, i) => (
            <div
              key={d.day}
              role="img"
              aria-label={`${dayName(i)}: ${time(d.activeMs)}`}
              tabIndex={i === stop ? 0 : -1}
              className={styles.column}
              data-slot="bar"
              data-shown={i === shown || undefined}
              data-today={i === last || undefined}
              onPointerEnter={() => setShown(i)}
              onFocus={() => {
                setStop(i);
                setShown(i);
              }}
              onBlur={() => setShown(null)}
            >
              {d.activeMs > 0 ? (
                <div className={styles.bar} style={{ height: `${(d.activeMs / top) * 100}%` }} />
              ) : null}
            </div>
          ))}
        </div>
        {shown !== null && days[shown] ? (
          <div
            className={styles.tip}
            style={{ ...x(shown), '--y': `${(days[shown].activeMs / top) * 100}%` } as CSSProperties}
            aria-hidden="true"
          >
            <span className={styles.tipValue}>{time(days[shown].activeMs)}</span>
            <span className={styles.tipDay}>{dayName(shown)}</span>
          </div>
        ) : null}
      </div>
      <div className={styles.axis} aria-hidden="true">
        {days.map((d, i) =>
          (last - i) % 7 === 0 ? (
            <span key={d.day} style={x(i)}>
              {i === last ? 'Today' : formatAxisDay(d.day, locale)}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}
