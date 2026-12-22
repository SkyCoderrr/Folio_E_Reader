import { useId, useRef, useState } from 'react';
import type { TxtBookPrefs, TxtEncoding } from '@contract/types';
import { Button, Dialog } from '../../ui/kit';
import { ApplyButton } from './ApplyButton';
import { EncodingList } from './EncodingList';
import { useFirstField } from './useFirstField';
import styles from './txt.module.css';

export function EncodingDialog({
  prefs,
  error,
  busy,
  onClose,
  onApply,
}: {
  /** Undefined while they load. */
  prefs: TxtBookPrefs | undefined;
  error: string;
  busy: boolean;
  onClose(): void;
  onApply(encoding: TxtEncoding): void;
}) {
  const [picked, setPicked] = useState<TxtEncoding | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  const value = picked ?? prefs?.encoding;
  // After an error even the current encoding can be applied: to try again, or to be sure of it.
  const unchanged = value === prefs?.encoding && !error;
  const firstField = useFirstField(form, 'input:checked', !!prefs);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      initialFocus={firstField}
      title="Text encoding"
      description="Choose another encoding if the text looks garbled."
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <ApplyButton type="submit" form={id} busy={busy} disabled={!prefs || unchanged} />
        </>
      }
    >
      <form
        id={id}
        ref={form}
        className={styles.body}
        onSubmit={(e) => {
          e.preventDefault();
          if (!prefs || busy || !value) return;
          if (unchanged) onClose();
          else onApply(value);
        }}
      >
        {prefs && value ? (
          <EncodingList
            value={value}
            // With a forced encoding, `detectedEncoding` only repeats it (contract: the one used).
            detected={prefs.encoding === 'auto' ? prefs.detectedEncoding : null}
            onChange={setPicked}
          />
        ) : error ? null : (
          <p role="status" className={styles.loading}>
            Loading…
          </p>
        )}
        {error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
