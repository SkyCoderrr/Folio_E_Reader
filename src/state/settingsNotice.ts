import { useEffect } from 'react';
import { toast } from 'sonner';
import { isAppError } from '../ipc/commands';
import { errorCopy } from '../ipc/errorCopy';
import { useSettings } from './settingsStore';

/** One toast for every settings failure: a repeat replaces it instead of stacking. */
const NOTICE = { id: 'settings-save' };
export const CHAPTER_REGEX = 'txt.chapterRegex';

/** The backend read the value and said no; anything else is a write that did not happen. */
const isRefusal = (error: unknown) =>
  isAppError(error) && (error.code === 'SETTINGS_INVALID' || error.code === 'SETTINGS_MANAGED_KEY');

/** Refused values have their own words; a failed write says that the change is not lost yet. */
export function settingsErrorCopy(error: unknown): string {
  if (!isRefusal(error))
    return 'Your last settings change could not be saved. Folio will keep trying while it is open.';
  return CHAPTER_REGEX in useSettings.getState().rejected
    ? 'The chapter heading pattern is not valid, so it was not saved. Correct it in Settings › TXT & CJK.'
    : errorCopy(error);
}

export function notifySettingsError(error: unknown): void {
  console.warn('Settings were not saved', error);
  toast.error(settingsErrorCopy(error), NOTICE);
}
export const dismissSettingsError = () => void toast.dismiss(NOTICE.id);

/**
 * Settings are written in the background, so nobody awaits a failure: tell the user where they are.
 * Off while the Settings screen is open (it shows the error itself). The automatic retries after
 * the first failure stay quiet; once the change is saved the notice goes.
 */
export function useSettingsNotice(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    return useSettings.subscribe(({ error, loaded }, before) => {
      if (!loaded || error === before.error) return;
      if (!error) dismissSettingsError();
      else if (!before.error || isRefusal(error)) notifySettingsError(error);
    });
  }, [enabled]);
}
