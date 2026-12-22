import type { ReactNode } from 'react';
import { Slider as BaseSlider } from '@base-ui/react/slider';
import { NumberField } from './NumberField';
import { ResetDot } from './ResetDot';
import styles from './kit.module.css';

export interface SliderProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  /** Short unit shown inside the number field. */
  unit?: string;
  /** Shows the reset dot (only when true). */
  modified?: boolean;
  onReset?: () => void;
  /** The caller draws the label and the reset dot itself. */
  bare?: boolean;
  /** Placed before and after the track (stepper buttons). */
  before?: ReactNode;
  after?: ReactNode;
}

/** Slider with a numeric field. The reset dot appears only when `modified`. */
export function Slider({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  modified,
  onReset,
  bare = false,
  before,
  after,
}: SliderProps) {
  return (
    <div className={styles.slider} data-field={bare ? undefined : ''}>
      {bare ? null : (
        <div className={styles.sliderHead}>
          <span className={styles.label}>{label}</span>
          <span className={styles.resetSlot}>
            {modified && onReset ? <ResetDot label={label} onReset={onReset} /> : null}
          </span>
        </div>
      )}
      <div className={styles.row}>
        {before}
        <BaseSlider.Root
          value={value}
          min={min}
          max={max}
          step={step}
          onValueChange={(v) => onChange(v as number)}
          thumbAlignment="edge"
          className={styles.sliderRoot}
        >
          <BaseSlider.Control className={styles.sliderControl}>
            <BaseSlider.Track className={styles.track}>
              <BaseSlider.Indicator className={styles.indicator} />
              <BaseSlider.Thumb aria-label={label} className={styles.thumb} />
            </BaseSlider.Track>
          </BaseSlider.Control>
        </BaseSlider.Root>
        {after}
        <NumberField
          value={value}
          min={min}
          max={max}
          step={step}
          unit={unit}
          aria-label={`${label} value`}
          onCommit={(v) => v !== null && onChange(v)}
        />
      </div>
    </div>
  );
}
