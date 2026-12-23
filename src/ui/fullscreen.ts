import { toast } from 'sonner';
import { errorCopy } from '../ipc/errorCopy';
import { invoke } from '../ipc/commands';
import { windowState } from './useWindowState';

/** Full screen belongs to the window, not to the book: its key and Escape are in navigation.ts. */
export const isFullscreen = (): boolean => windowState.get()?.fullscreen ?? false;
export function setFullscreen(fullscreen: boolean): void {
  void invoke('window_set_fullscreen', { fullscreen }).catch((e: unknown) => {
    console.warn('window command failed', e);
    toast.error(errorCopy(e));
  });
}
