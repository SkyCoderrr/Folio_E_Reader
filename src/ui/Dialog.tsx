import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { useOverlay } from '../state/overlayStore';
import { commitDraft } from '../engine/input/keyRouter';
import { Button } from './Button';
import { closeFocus } from './closeFocus';
import { useFocusHome } from './focusHome';
import { byKeyboard } from './lastInput';
import styles from './kit.module.css';

export interface DialogProps {
  trigger?: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Body between the description and the actions (e.g. a text field). */
  children?: ReactNode;
  title: string;
  description?: string;
  /** Action buttons; wrap a button in <DialogClose> to dismiss. */
  actions: ReactNode;
  /**
   * What has the focus first; default the first control. null while it does not exist yet: the dialog
   * itself then, not a button that happens to be there already.
   */
  initialFocus?: () => HTMLElement | null;
  onKeyDown?: (event: KeyboardEvent) => void;
  /**
   * Something was typed that would be lost: a press beside the dialog no longer closes it. 'ask': it
   * was real work, so Escape asks first whether to discard it, as the note card does.
   */
  dirty?: boolean | 'ask';
}

const reveal = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: 'nearest' });

export function Dialog({
  trigger,
  open,
  onOpenChange,
  children,
  title,
  description,
  actions,
  initialFocus,
  onKeyDown,
  dirty = false,
}: DialogProps) {
  const home = useFocusHome();
  const [inner, setInner] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  /** The popup that has had its first focus. */
  const placed = useRef<HTMLDivElement>(null);
  const isOpen = open ?? inner;
  useOverlay(useId(), 'modal', isOpen); // #13: dialogs own the keyboard and Escape
  /** A key opened it from a control, which gets the focus back when a key closes it. */
  const fromControl = useRef(false);
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (isOpen) fromControl.current = byKeyboard() && !!at && at !== document.body && !home?.()?.contains(at);
  }, [isOpen, home]);
  const [asking, setAsking] = useState(false);
  const latest = useRef(dirty);
  useEffect(() => {
    latest.current = dirty;
  });
  const change = (next: boolean) => {
    setAsking(false);
    setInner(next);
    onOpenChange?.(next);
  };
  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={(next, { reason, event, cancel }) => {
        const asks = reason === 'escape-key' && latest.current === 'ask';
        if (asks && !event.defaultPrevented) setAsking(true);
        // A field that dropped its own draft has used the Escape up.
        if (asks || event.defaultPrevented || (reason === 'outside-press' && latest.current)) cancel();
        else change(next);
      }}
    >
      {trigger ? <BaseDialog.Trigger render={trigger} /> : null}
      <BaseDialog.Portal>
        <BaseDialog.Backdrop
          className={styles.backdrop}
          onMouseDown={(e) => {
            e.preventDefault(); // the focus stays in the dialog
            // A value typed in a field counts from here on, as if the press had left the field.
            if (e.button === 0) commitDraft(document.activeElement);
          }}
        />
        <BaseDialog.Popup
          ref={popup}
          className={styles.dialog}
          onKeyDown={onKeyDown}
          initialFocus={initialFocus && (() => initialFocus() ?? popup.current)}
          onChange={() => setAsking(false)} // typing goes on
          onFocus={(e) => {
            // Base UI chooses the element a frame before it focuses it: the content may be there by now.
            if (e.target !== e.currentTarget || placed.current === e.currentTarget) return;
            placed.current = e.currentTarget;
            initialFocus?.()?.focus();
          }}
          finalFocus={
            home &&
            (() => closeFocus({ popup: popup.current, trigger: null, openedByKeyboard: fromControl.current, home }))
          }
        >
          <BaseDialog.Title className={styles.dialogTitle}>{title}</BaseDialog.Title>
          {description ? (
            <BaseDialog.Description className={styles.dialogDesc}>
              {description}
            </BaseDialog.Description>
          ) : null}
          {children}
          {asking && dirty ? (
            <div ref={reveal} className={styles.dialogAsk} role="status">
              <span>Discard changes?</span>
              <Button onClick={() => change(false)}>Discard</Button>
            </div>
          ) : null}
          <div className={styles.dialogActions}>{actions}</div>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export function DialogClose({ children }: { children: ReactElement }) {
  return <BaseDialog.Close render={children} />;
}
