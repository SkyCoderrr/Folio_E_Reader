import { useRef } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useBackLabel } from '../../state/navigation';
import { Button } from '../../ui/Button';
import { useFocusReturn } from './useFocusReturn';
import styles from './ReaderStatus.module.css';

interface OpeningProps {
  title: string;
  onBack: () => void;
  focusHome: () => HTMLElement | null;
}

export function OpeningStatus({ title, onBack, focusHome }: OpeningProps) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusReturn(ref, focusHome); // the text has arrived while Cancel had the focus
  return (
    <div ref={ref} className={`${styles.center} ${styles.page}`}>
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
            {useBackLabel()}
          </Button>
          {onEncoding ? <Button onClick={onEncoding}>Text encoding…</Button> : null}
          <Button onClick={onRetry}>Try again</Button>
        </div>
      </div>
    </div>
  );
}
