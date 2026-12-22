import { useId, useRef } from 'react';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import clsx from 'clsx';
import type { MenuEntry } from '../../ui/Menu';
import { useOverlay } from '../../state/overlayStore';
import kit from '../../ui/kit.module.css';

/** The kit's command menu, opened at a point (right-click, Shift+F10 or a book's ⋯ button). */
export function BookMenu({
  open,
  x,
  y,
  items,
  onClose,
  focusHome,
}: {
  open: boolean;
  x: number;
  y: number;
  items: MenuEntry[];
  onClose: () => void;
  /** Where focus goes when the menu closes: what it was opened from. */
  focusHome: () => HTMLElement | null;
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
            className={clsx(kit.popup, kit.menuPopup)}
            aria-label="Book actions"
            finalFocus={() => focusHome() ?? true}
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
