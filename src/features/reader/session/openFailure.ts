import { isAppError } from '../../../ipc/commands';
import { errorCopy } from '../../../ipc/errorCopy';

const DAMAGED =
  'The file is damaged, or it is not a book Folio can read. Add a good copy to your library, or try again.';

/**
 * Why a book cannot be shown and what to do about it. The backend names its reasons; a failure
 * without a code comes from reading the file here, and then the file is what is wrong.
 */
export function openFailureCopy(reason: unknown): string {
  return isAppError(reason) && reason.code !== 'EPUB_INVALID' ? errorCopy(reason) : DAMAGED;
}
