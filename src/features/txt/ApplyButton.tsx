import type { ButtonProps } from '../../ui/Button';
import { Button } from '../../ui/kit';
import styles from './txt.module.css';

/**
 * Apply can stop working while it has the focus (it was just pressed, or the preview finds the
 * pattern broken). A disabled button drops the focus to <body>, so then it only looks and reads
 * as disabled.
 */
export function ApplyButton({
  busy,
  blocked = false,
  onClick,
  ...rest
}: { busy: boolean; blocked?: boolean } & Omit<ButtonProps, 'variant' | 'className' | 'children'>) {
  return (
    <Button
      variant="primary"
      className={styles.apply}
      aria-disabled={busy || blocked || undefined}
      onClick={busy ? (e) => e.preventDefault() : onClick}
      {...rest}
    >
      {busy ? 'Applying…' : 'Apply'}
    </Button>
  );
}
