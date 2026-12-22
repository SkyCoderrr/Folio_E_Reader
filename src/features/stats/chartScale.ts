const MIN = 60_000;
const STEPS = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480].map((m) => m * MIN);

/** Round gridline values from 0 up to the first one at or above `maxMs`, at most four above 0. */
export function timeTicks(maxMs: number): number[] {
  const step = STEPS.find((s) => Math.ceil(maxMs / s) <= 4) ?? STEPS.at(-1)!;
  const count = Math.max(1, Math.ceil(maxMs / step));
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}
