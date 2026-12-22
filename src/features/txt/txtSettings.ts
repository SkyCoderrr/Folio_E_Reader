import { errorCopy, regexProblem } from '../../ipc/errorCopy';
import type { TxtPrefsPatch } from '@contract/types';
import { invoke, isAppError } from '../../ipc/commands';
import { useSettings } from '../../state/settingsStore';
import type { ChapterDetectionValue, ChapterPreview } from './ChapterDetectionDialog';

/** Drops both queued work and stale responses when edits or dialog ownership change. */
export function chapterPreviewDebouncer(
  bookId: string,
  publish: (preview: ChapterPreview) => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let lastValid: Pick<ChapterPreview, 'count' | 'first20'> = {};
  const cancel = () => {
    clearTimeout(timer);
    generation++;
  };
  const run = (value: ChapterDetectionValue, delay: number) => {
    cancel();
    const request = generation;
    const defaults = useSettings.getState().settings.txt;
    const chapterRegex = value.chapterRegex ?? defaults.chapterRegex;
    if (!chapterRegex.trim()) {
      publish({ ...lastValid, state: 'error', invalid: true, error: 'Enter a pattern, or reset to default.' });
      return;
    }
    publish({ ...lastValid, state: 'loading' });
    timer = setTimeout(() => {
      void invoke('txt_preview_split', {
        bookId,
        chapterRegex,
        headingMaxChars: value.headingMaxChars ?? defaults.headingMaxChars,
      })
        .then((result) => {
          if (request !== generation) return;
          lastValid = { count: result.count, first20: result.first20 };
          publish({ state: 'ok', ...lastValid });
        })
        .catch((error: unknown) => {
          if (request !== generation) return;
          publish({
            ...lastValid,
            state: 'error',
            error: message(error),
            invalid: isAppError(error) && error.code === 'TXT_REGEX_INVALID',
            detail: regexProblem(error),
          });
        });
    }, delay);
  };
  return {
    cancel,
    /** The rules the dialog opens with: at once. */
    show: (value: ChapterDetectionValue) => run(value, 0),
    edit: (value: ChapterDetectionValue) => run(value, 250),
  };
}
/** #10: user copy for the failure (TXT_DECODE_FAILED, TXT_REGEX_INVALID, ...), never its message. */
export const message = errorCopy;

export async function prepareTxtPreferences(bookId: string, patch: TxtPrefsPatch) {
  const prefs = await invoke('txt_prefs_set', { bookId, patch });
  const manifest = await invoke('txt_prepare', { bookId });
  return { prefs: { ...prefs, detectedEncoding: manifest.detectedEncoding }, manifest };
}
