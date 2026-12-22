import type { ErrorCode } from '@contract/types';
import { isAppError } from './commands';

/**
 * User-facing copy for every ErrorCode (#10). The contract's `message` is English for logs only;
 * the UI never shows it. Unknown rejections (a plain Error from the UI itself) get the generic copy.
 */
const COPY: Record<ErrorCode, string> = {
  INVALID_ARGUMENT: 'Something went wrong. Please try again.',
  INTERNAL: 'Something went wrong. Please try again.',
  NOT_IMPLEMENTED: 'This is not available in this version.',
  IPC_ERROR: 'The app did not respond. Please try again.',
  IO_ERROR: 
    'A file could not be read or written. Check that the drive is connected and not full, then try again.',
  DB_ERROR: 
    'Folio could not use its library data. Try again; if it keeps happening, restart Folio.',
  DB_VERSION_UNSUPPORTED: 
    'This library was created by a newer version of Folio. Update Folio to use it.',
  WINDOW_OP_FAILED: 'The window could not be changed.',
  SETTINGS_INVALID: 'That setting could not be saved.',
  SETTINGS_MANAGED_KEY: 'That setting is managed elsewhere.',
  BOOK_NOT_FOUND: 'This book is no longer in your library.',
  BOOK_FILE_MISSING: 'The book file is missing. It may have been moved or deleted.',
  BOOK_DRM_PROTECTED: "This book is DRM-protected and can't be opened",
  BOOK_FIXED_LAYOUT: "Fixed-layout books aren't supported yet",
  EPUB_INVALID: 'This book could not be read. The file may be damaged.',
  IMPORT_EMPTY_FILE: 'The file is empty.',
  LIBRARY_FOLDER_INVALID: 
    'The library folder is not available. Reconnect its drive, or choose another folder in Settings.',
  TXT_DECODE_FAILED: 
    "This doesn't look like a text file. If it is one, choose its text encoding.",
  TXT_REGEX_INVALID: 'The chapter pattern is not valid.',
  BOOKMARK_NOT_FOUND: 'That bookmark no longer exists.',
  ANNOTATION_NOT_FOUND: 'That highlight no longer exists.',
  ANNOTATION_CHANGED: 'This highlight was changed in the meantime, so this change was not saved. Try again.',
  SHORTCUT_INVALID: 'That shortcut cannot be used.',
  SHORTCUT_IN_USE: 'That shortcut is used by another app.',
  SHORTCUT_REGISTER_FAILED: 'The shortcut could not be registered.',
};

export const GENERIC_ERROR = 'Something went wrong. Please try again.';

/** The copy to show for any rejection. */
export function errorCopy(reason: unknown): string {
  return isAppError(reason) ? COPY[reason.code] : GENERIC_ERROR;
}

/** Why a file was not added. Its text encoding can only be chosen once it is a book. */
export function importErrorCopy(reason: unknown): string {
  return isAppError(reason) && reason.code === 'TXT_DECODE_FAILED'
    ? 'This is not a text file, although its name ends in .txt.'
    : errorCopy(reason);
}

/** Where a chapter pattern breaks, in the words of the pattern compiler (it has no copy of its own). */
export function regexProblem(reason: unknown): string | null {
  if (!isAppError(reason) || reason.code !== 'TXT_REGEX_INVALID') return null;
  const { message } = (reason.details ?? {}) as { message?: unknown };
  return typeof message === 'string' && message.trim() ? message.trim() : null;
}

/** Startup and Settings share the contract's recovery path, without backend log messages. */
export function bossKeyFailureCopy(chord: string, reason: unknown): string {
  return isAppError(reason) && reason.code === 'SHORTCUT_IN_USE'
    ? `Boss key ${chord} is in use by another app. Choose another in Settings › Keyboard.`
    : `Boss key ${chord}: ${errorCopy(reason)} Choose another in Settings › Keyboard.`;
}
