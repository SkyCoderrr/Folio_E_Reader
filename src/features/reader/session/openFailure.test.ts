import { expect, it } from 'vitest';
import { openFailureCopy } from './openFailure';

it('says that a file which cannot be read is damaged, and names every other reason', () => {
  for (const e of [new Error('End of central directory not found'), { code: 'EPUB_INVALID', message: 'no OPF' }])
    expect(openFailureCopy(e)).toMatch(/^The file is damaged.*Add a good copy/);
  expect(openFailureCopy({ code: 'BOOK_FILE_MISSING', message: '' })).toContain('file is missing');
});
