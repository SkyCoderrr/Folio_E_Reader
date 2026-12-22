import type { TxtEncoding } from '@contract/types';
import { ENCODING_LABELS } from './encodingLabels';
import styles from './txt.module.css';

const ORDER = Object.keys(ENCODING_LABELS) as Exclude<TxtEncoding, 'auto'>[];

export interface EncodingListProps {
  value: TxtEncoding;
  /** The encoding "Automatic" found; null while it is unknown. */
  detected: TxtEncoding | null;
  onChange: (enc: TxtEncoding) => void;
}

/** Native radios: the arrow keys move and choose, Enter submits the form around them. */
export function EncodingList({ value, detected, onChange }: EncodingListProps) {
  const rows: { enc: TxtEncoding; label: string; hint?: string }[] = [
    {
      enc: 'auto',
      label: 'Automatic',
      hint: detected && detected !== 'auto' ? `Detected ${ENCODING_LABELS[detected]}` : undefined,
    },
    ...ORDER.map((enc) => ({ enc, label: ENCODING_LABELS[enc] })),
  ];
  return (
    <div role="radiogroup" aria-label="Text encoding" className={styles.list}>
      {rows.map(({ enc, label, hint }) => (
        <label key={enc} className={styles.option}>
          <input
            type="radio"
            name="txt-encoding"
            className={styles.radio}
            checked={enc === value}
            onChange={() => onChange(enc)}
          />
          {label}
          {hint ? <span className={styles.hint}>{hint}</span> : null}
        </label>
      ))}
    </div>
  );
}
