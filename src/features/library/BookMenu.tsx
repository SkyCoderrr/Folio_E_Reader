import { CommandMenu, type MenuEntry } from '../../ui/Menu';
import styles from './LibraryView.module.css';

/** The menu of the selected books, at a point (right-click, Shift+F10 or a book's ⋯ button). */
export function BookMenu({
  open,
  x,
  y,
  items,
  onClose,
}: {
  open: boolean;
  x: number;
  y: number;
  items: MenuEntry[];
  onClose: () => void;
}) {
  return (
    <CommandMenu
      open={open}
      onOpenChange={(next) => !next && onClose()}
      items={items}
      positioner={{
        anchor: { getBoundingClientRect: () => DOMRect.fromRect({ x, y }) },
        side: 'bottom',
        align: 'start',
        collisionPadding: 4,
      }}
      className={styles.menu}
      label="Book actions"
    />
  );
}
