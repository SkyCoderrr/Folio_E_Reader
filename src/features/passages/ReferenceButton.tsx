import { useSyncExternalStore } from 'react';
import { PanelRight } from 'lucide-react';
import { IconButton } from '../../ui/IconButton';
import type { ReaderSession } from '../reader/session/ReaderSession';

/**
 * The passage kept beside the page, in the title bar: only while there is one and the page has no
 * margin for the card or its tab.
 */
export function ReferenceButton({ session }: { session: ReaderSession }) {
  const { subscribe, getState } = session.reference;
  const { item, inBar, open } = useSyncExternalStore(subscribe, getState, getState);
  if (!item || !inBar) return null;
  return (
    <IconButton
      label="Reference"
      aria-expanded={open}
      onClick={(e) => {
        if (open) session.reference.setOpen(false);
        else session.panels.openReference(e.detail === 0);
      }}
    >
      <PanelRight size={20} strokeWidth={1.5} aria-hidden />
    </IconButton>
  );
}
