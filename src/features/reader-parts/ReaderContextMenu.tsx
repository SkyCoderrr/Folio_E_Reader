import { useEffect, useId, useMemo, useRef } from 'react';
import { Menu } from '@base-ui/react/menu';
import clsx from 'clsx';
import { useOverlay } from '../../state/overlayStore';
import type { MenuEntry } from '../../ui/Menu';
import kit from '../../ui/kit.module.css';
import { useBookPress } from './bookPress';
import { useLast } from './useLast';
import styles from './parts.module.css';

export interface ReaderContextMenuProps {
  /** Position in the app window; null = closed. Close it when the page moves (useBookMove). */
  at: { x: number; y: number } | null;
  items: MenuEntry[];
  onClose: () => void;
  /** Where focus goes on close: the reading surface. */
  focusHome?: () => HTMLElement | null;
}

/** Menu at a point: arrows, type-ahead, Escape; a press on the page closes it. */
export function ReaderContextMenu({
  at: current,
  items,
  onClose,
  focusHome,
}: ReaderContextMenuProps) {
  const open = current !== null;
  const at = useLast(current);
  useOverlay(useId(), 'modal', open);
  useBookPress(open, onClose);
  // As in ui/Menu: the command runs in the update that closes the menu, and only once.
  const selected = useRef<(() => void) | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  // A right-click elsewhere moves the open menu; that press took the focus with it.
  useEffect(() => {
    if (current) popup.current?.focus();
  }, [current]);
  const x = at?.x ?? 0;
  const y = at?.y ?? 0;
  const anchor = useMemo(() => ({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) }), [x, y]);
  return (
    <Menu.Root
      open={open}
      modal={false}
      onOpenChange={(next) => {
        if (next) return;
        const run = selected.current;
        selected.current = null;
        onClose();
        run?.();
      }}
    >
      <Menu.Portal>
        <Menu.Positioner
          className={styles.menuPositioner}
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={2}
          collisionPadding={4}
        >
          <Menu.Popup
            ref={popup}
            className={clsx(kit.popup, kit.menuPopup, styles.menu)}
            aria-label="Reading"
            onContextMenu={(e) => e.preventDefault()}
            finalFocus={() => {
              // A command that opened a panel or dialog keeps the focus it took.
              const focused = document.activeElement;
              const ours =
                !focused ||
                focused === document.body ||
                focused.localName === 'iframe' ||
                popup.current?.contains(focused);
              return ours ? (focusHome?.() ?? true) : false;
            }}
          >
            {items.map((it, i) =>
              it.type === 'separator' ? (
                <Menu.Separator key={i} className={kit.sep} />
              ) : (
                <Menu.Item
                  key={i}
                  className={clsx(kit.item, it.danger && kit.itemDanger)}
                  onClick={() => void (selected.current = it.onSelect)}
                >
                  {it.label}
                  {it.shortcut ? <span className={kit.shortcut}>{it.shortcut}</span> : null}
                </Menu.Item>
              ),
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
