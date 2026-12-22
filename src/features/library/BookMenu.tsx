import { useId, useRef } from 'react';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import clsx from 'clsx';
import type { MenuEntry } from '../../ui/Menu';
import { useOverlay } from '../../state/overlayStore';
import kit from '../../ui/kit.module.css';
import styles from './LibraryView.module.css';

/** The kit's command menu, opened at a point (right-click, Shift+F10 or a book's ⋯ button). */
export function BookMenu({
  open,
  x,
  y,
  items,
  onClose,
  focusHome,
  keyboard,
}: {
  open: boolean;
  x: number;
  y: number;
  items: MenuEntry[];
  onClose: () => void;
  /** Where focus goes when the menu closes: what it was opened from. */
  focusHome: () => HTMLElement | null;
  /** Opened by a key: it starts on the first command. */
  keyboard: boolean;
}) {
  const selected = useRef<(() => void) | null>(null);
  useOverlay(useId(), 'modal', open); // #13: library shortcuts stay off while it is open
  return (
    <BaseMenu.Root
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        // As in ui/Menu: the command runs as part of the close, so nothing opens under the menu.
        const run = selected.current;
        selected.current = null;
        onClose();
        run?.();
      }}
    >
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          className={kit.positioner}
          anchor={{ getBoundingClientRect: () => DOMRect.fromRect({ x, y }) }}
          side="bottom"
          align="start"
          collisionPadding={4}
        >
          <BaseMenu.Popup
            className={clsx(kit.popup, kit.menuPopup, styles.menu)}
            aria-label="Book actions"
            finalFocus={() => focusHome() ?? true}
            onFocus={(e) => {
              if (
                keyboard &&
                e.target === e.currentTarget &&
                !e.currentTarget.contains(e.relatedTarget)
              )
                e.currentTarget.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
            }}
            onKeyDown={(e) => {
              // Base UI lets Tab walk out of an open menu; a menu closes, as in Windows.
              if (e.key !== 'Tab') return;
              e.preventDefault();
              onClose();
            }}
          >
            {items.map((it, i) =>
              it.type === 'separator' ? (
                <BaseMenu.Separator key={i} className={kit.sep} />
              ) : (
                <BaseMenu.Item
                  key={i}
                  className={clsx(kit.item, it.danger && kit.itemDanger)}
                  onClick={() => {
                    selected.current = it.onSelect;
                  }}
                >
                  {it.label}
                  {it.shortcut ? <span className={kit.shortcut}>{it.shortcut}</span> : null}
                </BaseMenu.Item>
              ),
            )}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}
