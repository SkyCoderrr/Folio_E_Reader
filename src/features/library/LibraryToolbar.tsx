import type { ReactNode, Ref } from 'react';
import { LayoutGrid, List } from 'lucide-react';
import { IconButton } from '../../ui/IconButton';
import { SortMenu } from './SortMenu';
import {
  FORMAT_FILTERS,
  PROGRESS_FILTERS,
  type FormatFilter,
  type ProgressFilter,
  type SortDir,
  type SortKey,
} from './libraryModel';
import styles from './LibraryToolbar.module.css';

/** Which books, in what order, and how they are shown. Stays in reach while the list scrolls. */
export function LibraryToolbar({
  ref,
  view,
  sort,
  dir,
  filter,
  formatFilter,
  onViewChange,
  onSort,
  onFilterChange,
  onFormatFilterChange,
  children,
}: {
  ref: Ref<HTMLDivElement>;
  view: 'grid' | 'list';
  sort: SortKey;
  dir: SortDir;
  filter: ProgressFilter;
  formatFilter: FormatFilter;
  onViewChange(view: 'grid' | 'list'): void;
  onSort(sort: SortKey, dir: SortDir): void;
  onFilterChange(filter: ProgressFilter): void;
  onFormatFilterChange(format: FormatFilter): void;
  /** Column headers of the list. */
  children?: ReactNode;
}) {
  return (
    <div ref={ref} className={styles.sticky}>
      <div className={styles.toolbar}>
        <div className={styles.chips} role="group" aria-label="Show">
          {PROGRESS_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={styles.chip}
              aria-pressed={filter === f.value}
              onClick={() => onFilterChange(f.value)}
            >
              {f.label}
            </button>
          ))}
          <span className={styles.divider} />
          {FORMAT_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={styles.chip}
              aria-pressed={formatFilter === f.value}
              onClick={() => onFormatFilterChange(formatFilter === f.value ? 'all' : f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className={styles.right}>
          <SortMenu sort={sort} dir={dir} onSort={onSort} />
          <div className={styles.views} role="group" aria-label="View">
            <IconButton
              label="Grid"
              action="library.viewGrid"
              aria-pressed={view === 'grid'}
              onClick={() => onViewChange('grid')}
            >
              <LayoutGrid size={16} strokeWidth={1.5} />
            </IconButton>
            <IconButton
              label="List"
              action="library.viewList"
              align="end"
              aria-pressed={view === 'list'}
              onClick={() => onViewChange('list')}
            >
              <List size={18} strokeWidth={1.5} />
            </IconButton>
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}
