import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CommandMenu, type MenuEntry } from '../../ui/Menu';
import { EDGE_PX, OFFSET_PX, tooHigh } from './menuRoom';
import { useLast } from './useLast';
import styles from './parts.module.css';

export interface ReaderContextMenuProps {
  /** Position in the app window; null = closed. */
  at: { x: number; y: number } | null;
  items: MenuEntry[];
  onClose: () => void;
}

/** Menu at a point: arrows, type-ahead, Escape. */
export function ReaderContextMenu({ at: current, items, onClose }: ReaderContextMenuProps) {
  const at = useLast(current);
  const popup = useRef<HTMLElement>(null);
  // In a short window neither side of the point has room for all entries: then the menu slides over
  // the point and has the whole height, before any entry is out of sight.
  const [height, setHeight] = useState(0);
  const measure = useCallback(() => {
    const el = popup.current;
    if (el) setHeight(el.scrollHeight + el.offsetHeight - el.clientHeight);
  }, []);
  const onPopup = useCallback(
    (el: HTMLElement | null) => {
      popup.current = el;
      measure();
    },
    [measure],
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
    <CommandMenu
      open={current !== null}
      onOpenChange={(next) => !next && onClose()}
      items={items}
      positioner={{
        className: styles.menuPositioner,
        anchor,
        side: 'bottom',
        align: 'start',
        sideOffset: OFFSET_PX,
        collisionPadding: EDGE_PX,
        collisionAvoidance: slides ? { side: 'shift', align: 'shift' } : undefined,
      }}
      className={styles.menu}
      label="Reading"
      onPopup={onPopup}
    />
  );
}
