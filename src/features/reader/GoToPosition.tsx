import { Popover } from '../../ui/Popover';
import { useShortcut } from '../../ui/useShortcut';
import { bookPercent } from '../toc/bookPercent';
import { GoToForm, type GoToPlaces } from './goto/GoToForm';
import styles from './GoToPosition.module.css';

export interface GoToPositionProps {
  progress: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  places: GoToPlaces;
  onGo: (progress: number) => void;
  focusHome: () => HTMLElement | null;
}

/** The percentage in the footer; pressing it (or Ctrl+G) asks where to go. */
export function GoToPosition({ progress, open, onOpenChange, places, onGo, focusHome }: GoToPositionProps) {
  const shortcut = useShortcut('position.goto');
  return (
    <Popover
      label="Go to"
      open={open}
      onOpenChange={onOpenChange}
      focusHome={focusHome}
      trigger={
        <button
          type="button"
          className={styles.percent}
          aria-label={`${bookPercent(progress)} read. Go to a chapter or position`}
          title={shortcut ? `Go to a chapter or position (${shortcut})` : 'Go to a chapter or position'}
        >
          {bookPercent(progress)}
        </button>
      }
    >
      <GoToForm places={places} progress={progress} onGo={onGo} onClose={() => onOpenChange(false)} />
    </Popover>
  );
}
