import type { InputHTMLAttributes, RefObject } from 'react';
import { Search, X } from 'lucide-react';
import styles from './SearchField.module.css';
import { Tooltip } from './Tooltip';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'type'> {
  ref: RefObject<HTMLInputElement | null>;
  /** Accessible name; the placeholder is the same unless it is given. */
  label: string;
  value: string;
  onChange(value: string): void;
  /** The key that leads here, shown while the field is empty and idle. */
  hint?: string;
}

/** A search field. While there is text in it, it shows the way to clear it. */
export function SearchField({ ref, label, value, onChange, hint, className, ...input }: Props) {
  return (
    <div className={`${styles.search} ${className ?? ''}`}>
      <Search size={16} strokeWidth={1.5} className={styles.icon} aria-hidden />
      <input
        ref={ref}
        // Not type=search: its own clear button is there only on hover or with the focus.
        type="text"
        role="searchbox"
        placeholder={label}
        aria-label={label}
        aria-keyshortcuts={hint}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...input}
      />
      {value ? (
        <Tooltip label="Clear">
          <button
            type="button"
            className={styles.clear}
            aria-label="Clear search"
            onClick={() => {
              onChange('');
              ref.current?.focus();
            }}
          >
            <X size={16} strokeWidth={1.5} aria-hidden />
          </button>
        </Tooltip>
      ) : hint ? (
        <span className={styles.hint}>{hint}</span>
      ) : null}
    </div>
  );
}
