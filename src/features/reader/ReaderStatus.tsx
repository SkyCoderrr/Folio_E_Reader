import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { Button } from '../../ui/Button';
import styles from './ReaderStatus.module.css';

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

export function OpeningStatus({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className={styles.center}>
      <div className={styles.opening} role="status">
        <LoaderCircle className={styles.spinner} size={24} strokeWidth={1.5} aria-hidden />
        <p className={styles.line}>Opening {title}…</p>
      </div>
      <Button variant="ghost" onClick={onBack}>
        Cancel
      </Button>
    </div>
  );
}

interface FailedProps {
  /** User copy (errorCopy), never a backend message. */
  message: string;
  onBack: () => void;
  onRetry: () => void;
  /** Only when another encoding can help (a TXT that could not be decoded). */
  onEncoding?: () => void;
}

/** The book cannot be shown: what happened, and every way on from here. */
export function FailedStatus({ message, onBack, onRetry, onEncoding }: FailedProps) {
  return (
    <div className={styles.center}>
      <div className={styles.card} role="alert">
        <h2 className={styles.heading}>This book could not be opened</h2>
        <p className={styles.message}>{message}</p>
        <div className={styles.actions}>
          <Button autoFocus variant="primary" onClick={onBack}>
            Back to library
          </Button>
          {onEncoding ? <Button onClick={onEncoding}>Text encoding…</Button> : null}
          <Button onClick={onRetry}>Try again</Button>
        </div>
      </div>
    </div>
  );
}
