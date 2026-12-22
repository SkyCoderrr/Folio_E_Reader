import { Tooltip } from './Tooltip';
import styles from './kit.module.css';

/**
 * The accent dot beside a changed setting: puts back its default. It disappears once pressed, so
 * keyboard focus moves to the setting's own control (inside the nearest `data-field`), never to
 * the page.
 */
export function ResetDot({
  label,
  onReset,
  align = 'end',
}: {
  label: string;
  onReset: () => void;
  align?: 'start' | 'end';
}) {
  return (
    <Tooltip label="Reset to default" align={align}>
      <button
        type="button"
        className={styles.resetDot}
        aria-label={`Reset ${label}`}
        data-reset=""
        onClick={(e) => {
          const field = e.currentTarget.closest('[data-field]');
          // The marked control first: a selector list would give whichever comes first in the page,
          // such as a button that the reset is about to remove.
          (
            field?.querySelector<HTMLElement>('[data-field-focus]') ??
            field?.querySelector<HTMLElement>(
              'input, [tabindex="0"], button:not([data-reset]):not([tabindex="-1"])',
            )
          )?.focus({ preventScroll: true });
          onReset();
        }}
      />
    </Tooltip>
  );
}
