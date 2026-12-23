import { formatSpeed, speedUnit, type SpeedUnit } from './format';
import type { StatsBookVM, StatsDayVM } from './StatsReport';

/**
 * Average speed per unit, weighted by time, the most read first. Characters of Chinese and of English
 * do not mix: a page of one is not a page of the other.
 */
export function averageSpeeds(books: StatsBookVM[]): string[] {
  const units: SpeedUnit[] = ['words', 'chars'];
  return units
    .map((unit) => {
      const own = books.filter((b) => b.charsPerMin && speedUnit(b.language) === unit);
      const ms = own.reduce((a, b) => a + b.activeMs, 0);
      const mean = ms > 0 ? own.reduce((a, b) => a + b.charsPerMin! * b.activeMs, 0) / ms : null;
      return { ms, label: formatSpeed(mean, own[0]?.language) };
    })
    .filter((u) => u.ms > 0)
    .sort((a, b) => b.ms - a.ms)
    .map((u) => u.label);
}

export function statsTotals(days: StatsDayVM[], books: StatsBookVM[]) {
  const sum = (d: { activeMs: number }[]) => d.reduce((a, x) => a + x.activeMs, 0);
  return {
    today: days.at(-1)?.activeMs ?? 0,
    week: sum(days.slice(-7)),
    month: sum(days.slice(-30)),
    all: sum(books) || sum(days),
    finished: books.filter((b) => b.finished).length,
    speeds: averageSpeeds(books),
  };
}
