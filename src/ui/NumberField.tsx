import { useLayoutEffect, useRef, useState } from 'react';
import { NumberField as BaseNumber } from '@base-ui/react/number-field';
import clsx from 'clsx';
import styles from './kit.module.css';

export interface NumberFieldProps {
  value: number | null;
  /** Fires on commit only (blur / Enter / step), already clamped by min/max. */
  onCommit: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Short unit shown inside the field ("px"). */
  unit?: string;
  'aria-label': string;
  className?: string;
}

/**
 * Numeric input; validation happens on commit, never per keystroke. Escape drops what was typed
 * (and is used up by that); a second Escape is the panel's. An emptied field shows its value again.
 */
export function NumberField({
  onCommit,
  className,
  unit,
  'aria-label': label,
  ...rest
}: NumberFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const typed = useRef(false);
  // The draft lives inside the Base UI root: a new key is what discards it.
  const [draft, setDraft] = useState({ key: 0, focus: false });
  useLayoutEffect(() => {
    if (!draft.focus) return;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [draft]);
  const discard = (focus: boolean) => {
    typed.current = false;
    setDraft((d) => ({ key: d.key + 1, focus }));
  };
  return (
    <BaseNumber.Root
      key={draft.key}
      {...rest}
      onValueCommitted={(v) => {
        typed.current = false;
        onCommit(v);
        if (v === null) discard(false);
      }}
      className={clsx(styles.numGroup, className)}
    >
      <BaseNumber.Group className={styles.numBox}>
        <BaseNumber.Input
          ref={input}
          aria-label={label}
          className={styles.input}
          style={unit ? { paddingRight: `calc(${unit.length * 0.7}ch + var(--space-4))` } : undefined}
          onChange={() => {
            typed.current = true;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && typed.current) {
              e.preventDefault();
              discard(true);
            } else if (e.key === 'Enter' && typed.current) {
              e.currentTarget.blur(); // commits
              e.currentTarget.focus({ preventScroll: true });
              e.currentTarget.select();
            }
          }}
        />
        {unit ? (
          <span className={styles.numUnit} aria-hidden>
            {unit}
          </span>
        ) : null}
      </BaseNumber.Group>
    </BaseNumber.Root>
  );
}
