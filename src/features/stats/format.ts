/** Presentational formatters for stats (view-model only; no IPC). */
export function formatMinutes(ms: number): string {
  if (ms > 0 && ms < 60000) return '< 1 min';
  const min = Math.round(Math.max(0, ms) / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** ST-04: CJK books read in chars/min, Latin books in words/min (Latin chars / 5.5). */
export const CHARS_PER_WORD = 5.5;
export const MIN_SPEED_MS = 5 * 60000;
export type SpeedUnit = 'chars' | 'words';
export function speedUnit(language: string | null | undefined): SpeedUnit {
  return !language || /^(zh|ja|ko)(-|$)/i.test(language) ? 'chars' : 'words';
}
export function formatSpeed(charsPerMin: number | null, language?: string | null): string {
  if (charsPerMin === null || !Number.isFinite(charsPerMin) || charsPerMin <= 0) return '—';
  const words = speedUnit(language) === 'words';
  const v = words ? charsPerMin / CHARS_PER_WORD : charsPerMin;
  return `${Math.round(v).toLocaleString('en-US')} ${words ? 'words' : 'chars'}/min`;
}

/**
 * ST-05: remaining reading time at `charsPerMin`, the speed over the latest 30 active minutes. The
 * reader footer, the library and the stats table all use that speed, so they agree. Null while it is
 * unknown (under 5 active minutes) or the length of the book is.
 */
export function timeLeftMs(b: {
  charsPerMin: number | null;
  progress: number;
  totalChars: number | null;
}): number | null {
  if (!b.charsPerMin || b.charsPerMin <= 0 || !b.totalChars) return null;
  return (b.totalChars * (1 - Math.min(1, b.progress)) * 60_000) / b.charsPerMin;
}
export function formatTimeLeft(ms: number | null): string {
  if (ms === null) return '—';
  return ms < 60_000 ? 'Less than a minute' : formatMinutes(ms);
}

export function formatPercent(progress: number): string {
  return `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
}

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** Calendar days between the two, in local time. Rounded: a day is 23 or 25 hours long when the clocks change. */
export const daysAgo = (d: Date, now: Date) =>
  Math.round((midnight(now) - midnight(d)) / 86_400_000);

/** A timestamp as the reader's own calendar day: "Today", "Yesterday", "Dec 12", "Dec 12, 2025". */
export function formatDay(iso: string | null, locale?: string, now = new Date()): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const ago = daysAgo(d, now);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  return d.toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

const localDate = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d);
};
/** 'YYYY-MM-DD' -> locale short month + day, e.g. "Oct 12". */
export function formatAxisDay(day: string | undefined, locale?: string): string {
  return day ? localDate(day).toLocaleDateString(locale, { month: 'short', day: 'numeric' }) : '';
}
/** 'YYYY-MM-DD' -> "Mon, Oct 12". */
export function formatLongDay(day: string, locale?: string): string {
  return localDate(day).toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' });
}
