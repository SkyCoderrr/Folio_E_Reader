import { useCallback, useId, useRef, useState, type ReactElement, type ReactNode, type RefCallback } from 'react';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import clsx from 'clsx';
import { overlays, useOverlay } from '../state/overlayStore';
import { inReader } from './focusHome';
import { byKeyboard } from './lastInput';
import { useScrollEdges } from './scrollEdges';
import { Tooltip, type TriggerTooltip } from './Tooltip';
import styles from './kit.module.css';

export type MenuEntry =
  | { type?: 'item'; label: string; shortcut?: string; danger?: boolean; onSelect: () => void }
  | { type: 'separator' };

interface FrameProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The control it hangs on. Without one it opens at a point: the positioner's `anchor`. */
  trigger?: ReactElement;
  /** Of the trigger, while this is closed. */
  tooltip?: TriggerTooltip;
  positioner?: Omit<BaseMenu.Positioner.Props, 'children'>;
  className?: string;
  label?: string;
  /** The popup, when it comes. */
  onPopup?: RefCallback<HTMLElement>;
}

/**
 * What every menu has in common. It is a modal overlay (#13: it owns the keyboard and Escape) and
 * closes instantly (no exit fade, fb4/G-PM5); Tab closes it too, as in Windows. In the reader it has no
 * backdrop, so that a press on the text is the same for a menu as for everything else that is open.
 */
export function MenuFrame({
  open,
  onOpenChange,
  trigger,
  tooltip,
  positioner,
  className,
  label,
  onPopup,
  children,
}: FrameProps & { children: ReactNode }) {
  const id = useId();
  const popup = useRef<HTMLDivElement>(null);
  const edges = useScrollEdges(popup);
  const popupRef = useCallback(
    (el: HTMLDivElement | null) => {
      const stop = edges(el);
      onPopup?.(el);
      return stop;
    },
    [edges, onPopup],
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const change = (next: boolean) => {
    // A press opens it before the browser has moved the focus to what was pressed.
    if (next) triggerRef.current?.focus({ preventScroll: true });
    // The focus goes back first: what a command opens finds it where the menu had it from.
    else overlays.close(id);
    onOpenChange(next);
  };
  useOverlay(id, 'modal', open, () => change(false), {
    holds: (el) => !!popup.current?.contains(el),
  });
  const button = trigger && <BaseMenu.Trigger ref={triggerRef} render={trigger} />;
  return (
    <BaseMenu.Root open={open} modal={!inReader()} onOpenChange={change}>
      {tooltip ? (
        <Tooltip {...tooltip} hidden={open}>
          {button}
        </Tooltip>
      ) : (
        button
      )}
      <BaseMenu.Portal>
        <BaseMenu.Positioner className={styles.positioner} {...positioner}>
          <BaseMenu.Popup
            ref={popupRef}
            className={clsx(styles.popup, styles.menuPopup, className)}
            aria-label={label}
            finalFocus={false}
            onContextMenu={(e) => e.preventDefault()}
            // At a point: opened by a key it starts on the first entry, as it does on a control.
            onFocus={({ target, currentTarget: menu, relatedTarget }) => {
              if (!trigger && target === menu && !menu.contains(relatedTarget) && byKeyboard())
                menu.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Tab') return;
              e.preventDefault();
              e.preventBaseUIHandler(); // it gives Shift+Tab to the trigger
              change(false);
            }}
          >
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

/**
 * A menu of commands. The selected one runs as part of the close (in onOpenChange(false), the same
 * update), so a command that swaps the screen (Settings, Back to Library) appears in the frame the
 * menu goes, and runs once even when Base UI re-dispatches the click (drag-release).
 */
export function CommandMenu({ items, onOpenChange, ...frame }: FrameProps & { items: MenuEntry[] }) {
  const selected = useRef<(() => void) | null>(null);
  return (
    <MenuFrame
      {...frame}
      onOpenChange={(next) => {
        const run = next ? null : selected.current;
        selected.current = null;
        onOpenChange(next);
        run?.();
      }}
    >
      {items.map((it, i) =>
        it.type === 'separator' ? (
          <BaseMenu.Separator key={i} className={styles.sep} />
        ) : (
          <BaseMenu.Item
            key={i}
            className={clsx(styles.item, it.danger && styles.itemDanger)}
            onClick={() => {
              selected.current = it.onSelect;
            }}
          >
            {it.label}
            {it.shortcut ? <span className={styles.shortcut}>{it.shortcut}</span> : null}
          </BaseMenu.Item>
        ),
      )}
    </MenuFrame>
  );
}

/** The command menu of a button. */
export function Menu({
  onOpenChange,
  ...menu
}: {
  trigger: ReactElement;
  tooltip?: TriggerTooltip;
  items: MenuEntry[];
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <CommandMenu
      {...menu}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
      }}
      positioner={{ sideOffset: 4 }}
    />
  );
}
