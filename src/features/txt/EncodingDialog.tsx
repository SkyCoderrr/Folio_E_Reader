import { useEffect, useId, useRef, useState } from 'react';
import type { TxtBookPrefs, TxtEncoding } from '@contract/types';
import { Button, Dialog } from '../../ui/kit';
import { EncodingList } from './EncodingList';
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
  useEffect(() => {
    if (prefs) form.current?.querySelector<HTMLElement>('input:checked')?.focus();
  }, [prefs]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Text encoding"
      description="Choose another encoding if the text looks garbled."
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            form={id}
            variant="primary"
            disabled={!prefs || busy || value === prefs.encoding}
          >
            {busy ? 'Applying…' : 'Apply'}
          </Button>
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
          if (value === prefs.encoding) onClose();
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
