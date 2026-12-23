import { useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Popover as BasePopover } from '@base-ui/react/popover';
import { overlays, useOverlay } from '../state/overlayStore';
import { Tooltip, type TriggerTooltip } from './Tooltip';
import styles from './kit.module.css';

export interface PopoverProps {
  trigger: ReactElement;
  /** Of the trigger, while this is closed. */
  tooltip?: TriggerTooltip;
  children: ReactNode;
  label: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The panel it lies over, or that it is a part of (overlayStore). */
  over?: string;
  /** It stays while the book is scrolled: it holds a setting that is judged in the text. */
  stays?: boolean;
}

/** Grows from the trigger: 150 ms scale 0.97 -> 1 + opacity (PRD 6.6). What closes it: overlayStore. */
export function Popover({
  trigger,
  tooltip,
  children,
  label,
  open,
  onOpenChange,
  over,
  stays,
}: PopoverProps) {
  const id = useId();
  const [inner, setInner] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const isOpen = open ?? inner;
  const button = <BasePopover.Trigger render={trigger} />;
  const change = (next: boolean) => {
    if (!next) overlays.close(id);
    setInner(next);
    onOpenChange?.(next);
  };
  useOverlay(id, 'popover', isOpen, () => change(false), {
    over,
    stays,
    holds: (el) => !!popup.current?.contains(el),
  });
  return (
    <BasePopover.Root open={isOpen} onOpenChange={(next) => change(next)}>
      {tooltip ? (
        <Tooltip {...tooltip} hidden={isOpen}>
          {button}
        </Tooltip>
      ) : (
        button
      )}
      <BasePopover.Portal>
        <BasePopover.Positioner className={styles.positioner} sideOffset={8}>
          <BasePopover.Popup
            ref={popup}
            className={styles.popup}
            aria-label={label}
            finalFocus={false}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
