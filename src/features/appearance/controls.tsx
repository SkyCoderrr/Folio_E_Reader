import { Fragment, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { ColorField, ResetDot, Segmented, Slider, Switch } from '../../ui/kit';
import { Tooltip } from '../../ui/Tooltip';
import { useSettings } from '../../state/settingsStore';
import { contrast, parseHex } from '../../engine/style/color';
import { FontPicker } from './FontPicker';
import { resetStyle, setStyle, useOverridden, useStyleValue } from './styleHooks';
import kit from '../../ui/kit.module.css';
import styles from './appearance.module.css';

/** Labelled row with a reset dot that exists only while `path` is overridden. */
export function Field({
  label,
  path,
  inline = false,
  children,
}: {
  label: string;
  path: string;
  /** Label and control on one line. */
  inline?: boolean;
  children: ReactNode;
}) {
  const modified = useOverridden(path);
  return (
    <div className={styles.field} data-inline={inline || undefined} data-field="">
      <div className={styles.fieldHead}>
        <span className={kit.label}>{label}</span>
        <span className={kit.resetSlot}>
          {modified ? <ResetDot label={label} onReset={() => resetStyle(path)} /> : null}
        </span>
      </div>
      {children}
    </div>
  );
}

interface NumProps {
  label: string;
  path: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  bare?: boolean;
}

/** Slider + numeric field bound to a style path; values are clamped before they reach the store. */
export function StyleSlider({ label, path, min, max, step, unit, bare }: NumProps) {
  const value = useStyleValue<number>(path);
  const modified = useOverridden(path);
  return (
    <Slider
      label={label}
      value={value}
      min={min}
      max={max}
      step={step}
      unit={unit}
      bare={bare}
      modified={modified}
      onReset={() => resetStyle(path)}
      onChange={(v) => setStyle(path, Math.min(max, Math.max(min, v)))}
    />
  );
}

const SIZE = { path: 'font.size', min: 10, max: 72 };

/** Text size: smaller and larger buttons around the slider (the same 1 px step as Ctrl+− / Ctrl+=). */
export function TextSize({ bare }: { bare?: boolean }) {
  const { path, min, max } = SIZE;
  const value = useStyleValue<number>(path);
  const modified = useOverridden(path);
  const set = (v: number) => setStyle(path, Math.min(max, Math.max(min, v)));
  const step = (by: number, label: string, className?: string) => (
    <Tooltip label={label}>
      <button
        type="button"
        className={`${styles.sizeStep} ${className ?? ''}`}
        aria-label={label}
        aria-disabled={value + by < min || value + by > max}
        onClick={() => set(value + by)}
      >
        A
      </button>
    </Tooltip>
  );
  return (
    <Slider
      label="Text size"
      bare={bare}
      value={value}
      min={min}
      max={max}
      unit="px"
      modified={modified}
      onReset={() => resetStyle(path)}
      onChange={set}
      before={step(-1, 'Smaller text')}
      after={step(1, 'Larger text', styles.sizeLarger)}
    />
  );
}

export function LineHeight({ bare }: { bare?: boolean }) {
  return (
    <StyleSlider label="Line height" path="text.lineHeight" min={1} max={3} step={0.05} bare={bare} />
  );
}

export function FontRow({ label, path, cjk }: { label: string; path: string; cjk?: boolean }) {
  const value = useStyleValue<string>(path);
  return (
    <Field label={label} path={path}>
      <FontPicker label={label} value={value} cjk={cjk} onChange={(f) => setStyle(path, f)} />
    </Field>
  );
}

export function Choice<T extends string>({
  label,
  path,
  options,
}: {
  label: string;
  path: string;
  options: { value: T; label: string }[];
}) {
  const value = useStyleValue<T>(path);
  return (
    <Field label={label} path={path}>
      <Segmented
        label={label}
        value={value}
        options={options}
        fill
        onChange={(v) => setStyle(path, v)}
      />
    </Field>
  );
}

export function ToggleRow({ label, path }: { label: string; path: string }) {
  const value = useStyleValue<boolean>(path);
  const modified = useOverridden(path);
  return (
    <div className={styles.toggleRow} data-field="">
      <Switch label={label} checked={value} onChange={(v) => setStyle(path, v)} />
      <span className={kit.resetSlot}>
        {modified ? <ResetDot label={label} onReset={() => resetStyle(path)} /> : null}
      </span>
    </div>
  );
}

export function ColorRow({ label, path }: { label: string; path: string }) {
  const value = useStyleValue<string>(path);
  return (
    <Field label={label} path={path} inline>
      <ColorField
        label={label}
        value={value.slice(0, 7)}
        onCommit={(hex) => setStyle(path, hex.toUpperCase())}
      />
    </Field>
  );
}

/** Below this, text is tiring to read (WCAG AA). */
const READABLE = 4.5;

/** Quietly beside the colours: the choice stays the reader's own. */
function ContrastNote({ of, problem }: { of: 'text' | 'accent'; problem: string }) {
  const ratio = useSettings(({ effectiveStyle: { colors } }) => {
    const [ink, page] = [parseHex(colors[of]), parseHex(colors.background)];
    return ink && page ? contrast(ink, page) : READABLE;
  });
  return (
    <div role="status">
      {ratio < READABLE ? (
        <p className={styles.note}>
          <Info size={14} strokeWidth={1.5} aria-hidden />
          {/* Rounded down: never "4.5:1" for a ratio that falls short of it. */}
          {problem} The contrast is{' '}
          {(Math.floor(ratio * 10) / 10).toLocaleString()}:1; aim for {READABLE.toLocaleString()}:1
          or more.
        </p>
      ) : null}
    </div>
  );
}

/** The colours of a theme. What was typed wrong for one look is not carried into the next. */
export function ColourRows() {
  const look = useSettings((s) => s.look);
  return (
    <Fragment key={look}>
      <ColorRow label="Background" path="colors.background" />
      <div>
        <ColorRow label="Text" path="colors.text" />
        <ContrastNote of="text" problem="Hard to read on this background." />
      </div>
      <div>
        <ColorRow label="Links and accent" path="colors.accent" />
        <ContrastNote of="accent" problem="Links are hard to see on this background." />
      </div>
      <SelectionRows />
    </Fragment>
  );
}

/** The selection highlight: one stored value (#RRGGBBAA), edited as a colour and its opacity. */
export function SelectionRows() {
  const path = 'colors.selection';
  const value = useStyleValue<string>(path);
  const rgb = value.slice(0, 7);
  const alpha = value.length === 9 ? parseInt(value.slice(7), 16) : 255;
  const percent = Math.round((alpha / 255) * 100);
  const write = (hex: string, opacity: number) => {
    const aa = Math.round((opacity / 100) * 255)
      .toString(16)
      .padStart(2, '0');
    setStyle(path, `${hex}${aa}`.toUpperCase());
  };
  return (
    <>
      <Field label="Selection" path={path} inline>
        <ColorField label="Selection" value={rgb} onCommit={(hex) => write(hex, percent)} />
      </Field>
      <Slider
        label="Selection opacity"
        value={percent}
        min={0}
        max={100}
        unit="%"
        onChange={(v) => write(rgb, Math.min(100, Math.max(0, v)))}
      />
    </>
  );
}
