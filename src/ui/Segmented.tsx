import { ToggleGroup } from '@base-ui/react/toggle-group';
import { Toggle } from '@base-ui/react/toggle';
import styles from './kit.module.css';

export interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  /** Take the whole width of the column. */
  fill?: boolean;
  /** Shows the value but cannot be changed; say why beside it (its text in `describedBy`). */
  disabled?: boolean;
  /** Id of the element that explains the control. */
  describedBy?: string;
}

/** Single-select toggle group; selection can't be cleared. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  fill,
  disabled,
  describedBy,
}: SegmentedProps<T>) {
  return (
    <ToggleGroup
      aria-label={label}
      value={[value]}
      onValueChange={(v) => v[0] !== undefined && onChange(v[0] as T)}
      className={styles.segmented}
      data-fill={fill || undefined}
      disabled={disabled}
      aria-disabled={disabled || undefined}
      aria-describedby={describedBy}
    >
      {options.map((o) => (
        <Toggle key={o.value} value={o.value} className={styles.seg}>
          {o.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
