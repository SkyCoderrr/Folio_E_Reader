import { useState } from 'react';

/** The latest non-null value: a popup that is fading out keeps what it was showing. */
export function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}
