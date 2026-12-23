import { ANNOTATION_COLORS, type AnnotationColor } from '@contract/types';
import { Tooltip } from '../../ui/Tooltip';
import { COLOR_NAMES } from './noteText';
import styles from './notes.module.css';

/** The four colours, each as it looks on the page. A tooltip names them. */
export function ColorDots({
  label,
  value,
  onPick,
  tabStop = true,
  above,
}: {
  label: string;
  value: AnnotationColor | null;
  onPick(color: AnnotationColor): void;
  /** Without it the owner moves the focus along the dots itself. */
  tabStop?: boolean;
  /** The names over the dots. */
  above?: boolean;
}) {
  return (
    <span className={styles.dots} role="group" aria-label={label}>
      {ANNOTATION_COLORS.map((color) => (
        <Tooltip key={color} label={COLOR_NAMES[color]} above={above}>
          <button
            type="button"
            className={styles.dotButton}
            data-note-color={color}
            aria-label={COLOR_NAMES[color]}
            aria-pressed={value === color}
            tabIndex={tabStop ? undefined : -1}
            onClick={() => onPick(color)}
          >
            <span className={styles.dot} />
          </button>
        </Tooltip>
      ))}
    </span>
  );
}
