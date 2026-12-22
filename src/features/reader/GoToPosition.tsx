import { useEffect, useRef } from 'react';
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
  /** Where the focus goes when it closes. `left`: a place was chosen. */
  focusHome: (left: boolean) => HTMLElement | null;
}

/** The percentage in the footer; pressing it (or Ctrl+G) asks where to go. */
export function GoToPosition({ progress, open, onOpenChange, places, onGo, focusHome }: GoToPositionProps) {
  const shortcut = useShortcut('position.goto');
  const left = useRef(false);
  useEffect(() => {
    if (open) left.current = false;
  }, [open]);
  const leave = () => {
    left.current = true;
    onOpenChange(false);
  };
  return (
    <Popover
      label="Go to"
      open={open}
      onOpenChange={onOpenChange}
      focusHome={() => focusHome(left.current)}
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
      <GoToForm places={places} progress={progress} onGo={onGo} onClose={leave} />
    </Popover>
  );
}
