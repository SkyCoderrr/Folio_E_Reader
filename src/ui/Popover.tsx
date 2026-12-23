import { useCallback, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Popover as BasePopover } from '@base-ui/react/popover';
import { useOverlay } from '../state/overlayStore';
import { closeFocus, fromKeyboard } from './closeFocus';
import { useFocusHome } from './focusHome';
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
  /** Where a pointer close sends focus; default the reader's text, outside the reader the trigger. */
  focusHome?: () => HTMLElement | null;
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
  focusHome,
  over,
  stays,
}: PopoverProps) {
  const text = useFocusHome();
  const home = focusHome ?? text;
  const [inner, setInner] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openedByKeyboard = useRef(false);
  const finalFocus = useCallback(
    () => {
      const byKey = openedByKeyboard.current;
      openedByKeyboard.current = false; // the next time it may be opened from elsewhere (`open`)
      return closeFocus({
        popup: popup.current,
        trigger: triggerRef.current,
        openedByKeyboard: byKey,
        home,
      });
    },
    [home],
  );
  const isOpen = open ?? inner;
  const button = <BasePopover.Trigger ref={triggerRef} render={trigger} />;
  const change = (next: boolean) => {
    setInner(next);
    onOpenChange?.(next);
  };
  useOverlay(useId(), 'popover', isOpen, () => change(false), { over, stays });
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
