import { useEffect } from 'react';
import { isEditing } from '../engine/input/keyRouter';

/**
 * WebView2's page menu (Refresh, Save as, Print) does not belong in the app. It stays where it is
 * useful: on text fields and on selected text.
 */
export function useNoBrowserMenu(): void {
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      if (!isEditing(e.target) && !window.getSelection()?.toString()) e.preventDefault();
    };
    window.addEventListener('contextmenu', onContextMenu);
    return () => window.removeEventListener('contextmenu', onContextMenu);
  }, []);
}
