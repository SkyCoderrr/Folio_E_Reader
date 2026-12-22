import type { ReactNode } from 'react';
import { ResetDot, Slider } from '../../ui/kit';
import styles from './settings.module.css';

export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className={styles.group}>
      {title ? <h3 className={styles.groupTitle}>{title}</h3> : null}
      {children}
    </section>
  );
}

/** A labelled control row: text on the left, control on the right (below it when space is short). */
export function Row({
  title,
  hint,
  wide = false,
  onReset,
  children,
}: {
  title: string;
  hint?: ReactNode;
  /** The control takes the slider column (sliders, font pickers). */
  wide?: boolean;
  /** Shows the reset dot; leave out while the setting has its default. */
  onReset?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className={styles.row} data-field="">
      <div className={styles.rowText}>
        <div className={styles.rowTitle}>
          {title}
          {onReset ? <ResetDot label={title} align="start" onReset={onReset} /> : null}
        </div>
        {hint ? <div className={styles.rowHint}>{hint}</div> : null}
      </div>
      {children ? (
        <div className={styles.rowControl} data-wide={wide || undefined}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

export interface NumSettingProps {
  label: string;
  unit: string;
  value: number;
  /** Default from settings.defaults.json; the reset dot shows when value differs. */
  def: number;
  min: number;
  max: number;
  step?: number;
  /** Stored units per shown unit (1000: stored in ms, shown in seconds); min/max/step are shown units. */
  scale?: number;
  hint?: string;
  onChange: (v: number) => void;
  /** Reset to default (patch value null). */
  onReset: () => void;
}

/** Slider + number field. Range comes from PRD 8.2-8.5. A unit too long for the field joins the title. */
export function NumSetting({
  label,
  unit,
  hint,
  def,
  value,
  scale = 1,
  onChange,
  onReset,
  ...range
}: NumSettingProps) {
  const short = unit.length <= 4;
  const said = label.toLowerCase().includes(unit); // "Lines per tap" needs no "(lines)"
  return (
    <Row
      title={short || said ? label : `${label} (${unit})`}
      hint={hint}
      wide
      onReset={value === def ? undefined : onReset}
    >
      <Slider
        bare
        label={said ? label : `${label} (${unit})`}
        unit={short ? unit : undefined}
        value={value / scale}
        onChange={(v) => onChange(scale === 1 ? v : Math.round(v * scale))}
        {...range}
      />
    </Row>
  );
}
