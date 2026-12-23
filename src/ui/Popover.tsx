import { useCallback, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Popover as BasePopover } from '@base-ui/react/popover';
import { useOverlay } from '../state/overlayStore';
import { useBookPress } from './bookPress';
import { closeFocus, fromKeyboard } from './closeFocus';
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
  /** Where a pointer close sends focus (the reader's text); default the trigger. See closeFocus. */
  focusHome?: () => HTMLElement | null;
}

/** Grows from the trigger: 150 ms scale 0.97 -> 1 + opacity (PRD 6.6). A modal overlay while open (#13). */
export function Popover({
  trigger,
  tooltip,
  children,
  label,
  open,
  onOpenChange,
  focusHome,
}: PopoverProps) {
  const [inner, setInner] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openedByKeyboard = useRef(false);
  const finalFocus = useCallback(
    (closeType: string) => {
      const byKeyboard = openedByKeyboard.current;
      openedByKeyboard.current = false; // the next time it may be opened from elsewhere (`open`)
      return closeFocus({
        closeType,
        popup: popup.current,
        trigger: triggerRef.current,
        openedByKeyboard: byKeyboard,
        home: focusHome,
      });
    },
    [focusHome],
  );
  const isOpen = open ?? inner;
  const button = <BasePopover.Trigger ref={triggerRef} render={trigger} />;
  const change = (next: boolean) => {
    setInner(next);
    onOpenChange?.(next);
  };
  useOverlay(useId(), 'modal', isOpen);
  useBookPress(isOpen, () => change(false)); // a press in the book is an outside press too
  return (
    <BasePopover.Root
      open={isOpen}
      onOpenChange={(next, details) => {
        if (next) openedByKeyboard.current = fromKeyboard(details.event);
        change(next);
      }}
    >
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
            finalFocus={finalFocus}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
