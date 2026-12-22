import { useEffect, useState, type ReactNode } from 'react';
import type { AppInfo } from '@contract/types';
import { invoke } from '../ipc/commands';
import { TitleBarModeContext } from '../ui/titleBarMode';
import { useFullscreenKeys } from './useFullscreenKeys';
import { useNoBrowserMenu } from './useNoBrowserMenu';
import { useTouchTitleBar } from './useTouchTitleBar';

/** What the window needs on every screen, the loading and error screens included. */
export function WindowShell({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<AppInfo['titleBarMode']>('custom');
  useEffect(() => {
    let disposed = false;
    void invoke('app_info', {})
      .then((info) => {
        if (!disposed) setMode(info.titleBarMode);
      })
      .catch((e: unknown) => console.warn('app_info failed', e));
    return () => {
      disposed = true;
    };
  }, []);
  useFullscreenKeys();
  useNoBrowserMenu();
  useTouchTitleBar();
  return <TitleBarModeContext value={mode}>{children}</TitleBarModeContext>;
}
