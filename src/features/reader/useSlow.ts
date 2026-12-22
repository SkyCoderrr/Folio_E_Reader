import { useEffect, useState } from 'react';

/** Most books open faster than this; a message that only flashes by is worse than none. */
const OPENING_DELAY_MS = 250;

/** True once `waiting` has lasted long enough to be worth mentioning. */
export function useSlow(waiting: boolean, ms = OPENING_DELAY_MS): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setSlow(true), ms);
    return () => {
      clearTimeout(t);
      setSlow(false);
    };
  }, [waiting, ms]);
  return waiting && slow;
}
