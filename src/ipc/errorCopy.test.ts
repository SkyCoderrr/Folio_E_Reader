import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { errorCopy, bossKeyFailureCopy, importErrorCopy, regexProblem } from './errorCopy';
it('matches the DRM and fixed-layout contract strings', () => {
  const contract = readFileSync('contract/errors.md', 'utf8');
  for (const code of ['BOOK_DRM_PROTECTED', 'BOOK_FIXED_LAYOUT'] as const) {
    const copy = errorCopy({ code, message: 'private log message' });
    expect(contract).toContain('UI copy: "' + copy + '"');
  }
});
it('names the conflicted boss chord and its Settings recovery path without backend copy', () => {
  expect(bossKeyFailureCopy('Ctrl+Alt+J', { code: 'SHORTCUT_IN_USE', message: 'raw native failure' }))
    .toBe('Boss key Ctrl+Alt+J is in use by another app. Choose another in Settings › Keyboard.');
  expect(bossKeyFailureCopy('Ctrl+Alt+J', { code: 'SHORTCUT_REGISTER_FAILED', message: 'raw native failure' })).not.toContain('raw native');
});

it('describes what failed, not what the user did not do, and gives a next step', () => {
  const copy = (code: 'TXT_DECODE_FAILED' | 'DB_ERROR' | 'IO_ERROR') => errorCopy({ code, message: 'raw' });
  expect(copy('TXT_DECODE_FAILED')).toMatch(/doesn't look like a text file.*choose its text encoding/);
  expect(copy('DB_ERROR')).not.toContain('updated'); // reading fails with it too
  expect(copy('IO_ERROR')).toContain('try again');
});
it('does not offer an encoding for a file that was not added', () => {
  expect(importErrorCopy({ code: 'TXT_DECODE_FAILED', message: 'raw' })).toMatch(/not a text file(?!.*encoding)/);
  expect(importErrorCopy({ code: 'IMPORT_EMPTY_FILE', message: 'raw' })).toBe('The file is empty.');
});
it('passes on where a chapter pattern breaks, from the details only', () => {
  const details = { message: 'Opening parenthesis without closing', position: 3 };
  expect(regexProblem({ code: 'TXT_REGEX_INVALID', message: 'log', details })).toBe(details.message);
  expect(regexProblem({ code: 'TXT_REGEX_INVALID', message: 'log' })).toBeNull();
  expect(regexProblem({ code: 'IO_ERROR', message: 'log', details })).toBeNull();
});
