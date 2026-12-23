import { useEffect, useRef } from 'react';
import { Undo2, X } from 'lucide-react';
import { Tooltip } from '../../ui/Tooltip';
import { useShortcut } from '../../ui/useShortcut';
import { bookPercent } from '../toc/bookPercent';
import { useFocusReturn } from './useFocusReturn';
import styles from './JumpPill.module.css';

interface Props {
  /** Progress of the place the reader jumped from. */
  to: number;
  /** The chapter that place is in. */
  chapter?: string | null;
  onBack: () => void;
  onDismiss: () => void;
  focusHome: () => HTMLElement | null;
  /** Small enough for the bottom margin of a page (paged flow). */
  compact?: boolean;
  /** There is no margin to stand in: it goes by itself, unless the pointer or the focus is on it. */
  brief?: boolean;
}

/** How long a pill that covers text stays. Alt+Left and the More menu lead back after that. */
const BRIEF_MS = 6000;

/** After a jump: the way back to the page the reader left. It goes once they have read on. */
export function JumpPill({ to, chapter, onBack, onDismiss, focusHome, compact = false, brief = false }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const shortcut = useShortcut('history.back');
  useFocusReturn(ref, focusHome);
  useEffect(() => {
    if (!brief) return;
    const timer = setInterval(() => {
      const el = ref.current;
      if (el && !el.matches(':hover') && !el.contains(document.activeElement)) onDismiss();
    }, BRIEF_MS);
    return () => clearInterval(timer);
  }, [brief, to, onDismiss]);
  return (
    <div ref={ref} className={styles.pill} data-compact={compact || undefined} role="group" aria-label="Return to where you were">
      <Tooltip label={chapter} shortcut={shortcut}>
        <button
          type="button"
          className={styles.back}
          aria-keyshortcuts={shortcut}
          onClick={onBack}
        >
          <Undo2 size={16} strokeWidth={1.5} aria-hidden />
          Back to {bookPercent(to)}
        </button>
      </Tooltip>
      <Tooltip label="Stay here">
        <button
          type="button"
          className={styles.dismiss}
          aria-label="Stay here"
          onClick={onDismiss}
        >
          <X size={14} strokeWidth={1.5} aria-hidden />
        </button>
      </Tooltip>
    </div>
  );
}
