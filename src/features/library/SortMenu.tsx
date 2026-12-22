import { useId, useState } from 'react';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import clsx from 'clsx';
import { ArrowDownUp, Check, ChevronDown } from 'lucide-react';
import { useOverlay } from '../../state/overlayStore';
import kit from '../../ui/kit.module.css';
import { defaultSortDir, SORTS, sortInfo, type SortDir, type SortKey } from './libraryModel';
import styles from './LibraryToolbar.module.css';

/** The order of the library: what it is sorted by, and which end comes first. */
export function SortMenu({
  sort,
  dir,
  onSort,
}: {
  sort: SortKey;
  dir: SortDir;
  onSort: (sort: SortKey, dir: SortDir) => void;
}) {
  const [open, setOpen] = useState(false);
  useOverlay(useId(), 'modal', open);
  const { label, order } = sortInfo(sort);
  const item = (value: string, text: string) => (
    <BaseMenu.RadioItem
      key={value}
      value={value}
      closeOnClick
      className={clsx(kit.item, styles.radio)}
    >
      <span className={styles.tick}>
        <BaseMenu.RadioItemIndicator>
          <Check size={16} strokeWidth={1.5} />
        </BaseMenu.RadioItemIndicator>
      </span>
      {text}
    </BaseMenu.RadioItem>
  );
  return (
    <BaseMenu.Root open={open} onOpenChange={setOpen}>
      <BaseMenu.Trigger
        className={styles.sort}
        aria-label={`Sort: ${label}, ${order[dir === 'asc' ? 0 : 1]}`}
      >
        <ArrowDownUp size={16} strokeWidth={1.5} aria-hidden />
        <span className={styles.sortLabel}>{label}</span>
        <ChevronDown size={16} strokeWidth={1.5} aria-hidden className={styles.sortLabel} />
      </BaseMenu.Trigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          className={kit.positioner}
          sideOffset={4}
          align="end"
          collisionPadding={4}
        >
          <BaseMenu.Popup
            className={clsx(kit.popup, kit.menuPopup, styles.sortPopup)}
            onKeyDown={(e) => {
              if (e.key !== 'Tab') return; // as in BookMenu
              e.preventDefault();
              setOpen(false);
            }}
          >
            <BaseMenu.RadioGroup
              value={sort}
              aria-label="Sort by"
              onValueChange={(key: SortKey) => {
                if (key !== sort) onSort(key, defaultSortDir(key));
              }}
            >
              {SORTS.map((s) => item(s.key, s.label))}
            </BaseMenu.RadioGroup>
            <BaseMenu.Separator className={kit.sep} />
            <BaseMenu.RadioGroup
              value={dir}
              aria-label="Order"
              onValueChange={(next: SortDir) => onSort(sort, next)}
            >
              {item('asc', order[0])}
              {item('desc', order[1])}
            </BaseMenu.RadioGroup>
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}
