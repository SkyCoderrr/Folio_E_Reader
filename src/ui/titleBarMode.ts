import { createContext } from 'react';
import type { AppInfo } from '@contract/types';

/**
 * Who draws the window frame of this run (app_info.titleBarMode, fixed at launch). With "native"
 * Windows draws the title bar and its buttons above the page, so Folio's bar draws none.
 */
export const TitleBarModeContext = createContext<AppInfo['titleBarMode']>('custom');
