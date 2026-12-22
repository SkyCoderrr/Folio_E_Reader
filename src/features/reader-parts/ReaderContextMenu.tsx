import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Menu } from '@base-ui/react/menu';
import clsx from 'clsx';
import { useOverlay } from '../../state/overlayStore';
import { focusHomeOnClose } from '../../ui/closeFocus';
import type { MenuEntry } from '../../ui/Menu';
import { useScrollEdges } from '../../ui/scrollEdges';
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

/** From the window's edge, and from the point. */
const EDGE_PX = 4;
const OFFSET_PX = 2;

/** Neither above nor below `y` is there room for a menu this high. */
export const tooHigh = (height: number, y: number, windowHeight: number): boolean =>
  height > Math.max(y, windowHeight - y) - OFFSET_PX - EDGE_PX - 2; // it flips 2 px early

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
  // In a short window neither side of the point has room for all entries: then the menu slides over
  // the point and has the whole height, before any entry is out of sight.
  const [height, setHeight] = useState(0);
  const measure = useCallback(() => {
    const el = popup.current;
    if (el) setHeight(el.scrollHeight + el.offsetHeight - el.clientHeight);
  }, []);
  const edges = useScrollEdges(popup);
  const popupRef = useCallback(
    (el: HTMLDivElement | null) => {
      const stop = edges(el);
      measure();
      return stop;
    },
    [edges, measure],
  );
  useLayoutEffect(measure, [measure, current, items.length]);
  // A right-click elsewhere moves the open menu; that press took the focus with it.
  useEffect(() => {
    if (current) popup.current?.focus();
  }, [current]);
  const x = at?.x ?? 0;
  const y = at?.y ?? 0;
  const anchor = useMemo(() => ({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) }), [x, y]);
  const slides = tooHigh(height, y, window.innerHeight);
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
          sideOffset={OFFSET_PX}
          collisionPadding={EDGE_PX}
          collisionAvoidance={slides ? { side: 'shift', align: 'shift' } : undefined}
        >
          <Menu.Popup
            ref={popupRef}
            className={clsx(kit.popup, kit.menuPopup, styles.menu)}
            aria-label="Reading"
            onContextMenu={(e) => e.preventDefault()}
            finalFocus={() => focusHomeOnClose(popup.current, focusHome)}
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
