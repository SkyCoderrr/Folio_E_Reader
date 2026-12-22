import { useRef } from 'react';
import { Undo2, X } from 'lucide-react';
import { useShortcut } from '../../ui/useShortcut';
import { bookPercent } from '../toc/bookPercent';
import { useFocusReturn } from './useFocusReturn';
import styles from './JumpPill.module.css';

interface Props {
  /** Progress of the place the reader jumped from. */
  to: number;
  onBack: () => void;
  onDismiss: () => void;
  focusHome: () => HTMLElement | null;
}

/** After a jump: the way back to the page the reader left. It goes once they have read on. */
export function JumpPill({ to, onBack, onDismiss, focusHome }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const shortcut = useShortcut('history.back');
  useFocusReturn(ref, focusHome);
  return (
    <div ref={ref} className={styles.pill} role="group" aria-label="Return to where you were">
      <button
        type="button"
        className={styles.back}
        title={shortcut}
        aria-keyshortcuts={shortcut}
        onClick={onBack}
      >
        <Undo2 size={16} strokeWidth={1.5} aria-hidden />
        Back to {bookPercent(to)}
      </button>
      <button
        type="button"
        className={styles.dismiss}
        aria-label="Stay here"
        title="Stay here"
        onClick={onDismiss}
      >
        <X size={14} strokeWidth={1.5} aria-hidden />
      </button>
    </div>
  );
}
