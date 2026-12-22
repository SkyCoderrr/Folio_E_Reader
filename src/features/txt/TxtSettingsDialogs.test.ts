import { afterEach, expect, it, vi } from 'vitest';
import { chapterPreviewDebouncer, prepareTxtPreferences } from './txtSettings';
import { invoke } from '../../ipc/commands';
import { useSettings } from '../../state/settingsStore';
vi.mock('../../ipc/commands', async (original) => ({
  ...(await original<typeof import('../../ipc/commands')>()),
  invoke: vi.fn(),
}));
const chapterDefaults = { chapterRegex: null, headingMaxChars: null, paragraphMode: null };
const REGEX_COPY = 'The chapter pattern is not valid.'; // #10: user copy, not the message
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it('debounces preview by 250 ms, resolves nulls to defaults, and cancels on close', async () => {
  vi.useFakeTimers();
  vi.mocked(invoke).mockResolvedValue({ count: 1, first20: ['Chapter'] });
  const publish = vi.fn();
  const preview = chapterPreviewDebouncer('book', publish);
  preview.edit({ ...chapterDefaults, chapterRegex: 'old' });
  await vi.advanceTimersByTimeAsync(200);
  preview.edit(chapterDefaults);
  await vi.advanceTimersByTimeAsync(249);
  expect(invoke).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  const defaults = useSettings.getState().settings.txt;
  expect(invoke).toHaveBeenCalledExactlyOnceWith('txt_preview_split', {
    bookId: 'book',
    chapterRegex: defaults.chapterRegex,
    headingMaxChars: defaults.headingMaxChars,
  });
  expect(publish).toHaveBeenLastCalledWith({ state: 'ok', count: 1, first20: ['Chapter'] });
  preview.edit(chapterDefaults);
  preview.cancel();
  await vi.advanceTimersByTimeAsync(250);
  expect(invoke).toHaveBeenCalledOnce();
});

it('discards responses from an older preview and reports current errors', async () => {
  vi.useFakeTimers();
  let finish!: (value: Awaited<ReturnType<typeof invoke>>) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }) as ReturnType<typeof invoke>,
  );
  const publish = vi.fn();
  const preview = chapterPreviewDebouncer('book', publish);
  preview.edit(chapterDefaults);
  await vi.advanceTimersByTimeAsync(250);
  preview.edit({ ...chapterDefaults, chapterRegex: '[' });
  finish({ count: 99, first20: [] });
  await Promise.resolve();
  expect(publish).toHaveBeenLastCalledWith({ state: 'loading' });
  vi.mocked(invoke).mockRejectedValueOnce({ code: 'TXT_REGEX_INVALID', message: 'Invalid regex' });
  await vi.advanceTimersByTimeAsync(250);
  expect(publish).toHaveBeenLastCalledWith({ state: 'error', error: REGEX_COPY, invalid: true, detail: null });
  preview.cancel();
});

const before = { encoding: 'gb18030', detectedEncoding: 'gb18030', ...chapterDefaults };
/** A backend that keeps the preferences; `prepare` decides whether a book can be prepared with them. */
function backend(prepare: (prefs: typeof before) => Promise<unknown>) {
  const db = { prefs: { ...before } };
  vi.mocked(invoke).mockImplementation((async (cmd: string, args: { patch?: object }) => {
    if (cmd !== 'txt_prefs_set') return prepare(db.prefs);
    db.prefs = { ...db.prefs, ...args.patch };
    return { ...db.prefs };
  }) as never);
  return db;
}
const calls = () =>
  vi.mocked(invoke).mock.calls.map(([cmd, args]) => [cmd, (args as { patch?: object }).patch]);

it('saves an encoding or null chapter overrides before preparing again', async () => {
  const db = backend(async () => ({ detectedEncoding: 'big5' }));
  const result = await prepareTxtPreferences('book', { encoding: 'big5' });
  expect(result.prefs).toMatchObject({ encoding: 'big5', detectedEncoding: 'big5' });
  await prepareTxtPreferences('book', chapterDefaults);
  expect(calls()).toEqual([
    ['txt_prefs_set', {}],
    ['txt_prefs_set', { encoding: 'big5' }],
    ['txt_prepare', undefined],
    ['txt_prefs_set', {}],
    ['txt_prefs_set', chapterDefaults],
    ['txt_prepare', undefined],
  ]);
  expect(db.prefs.encoding).toBe('big5');
});

it('puts the old preferences back when the book cannot be prepared with the new ones', async () => {
  const failure = { code: 'TXT_DECODE_FAILED', message: 'NUL bytes' };
  const db = backend(async ({ encoding }) => {
    if (encoding === 'auto') throw failure;
    return { detectedEncoding: encoding };
  });
  const failed = prepareTxtPreferences('book', { encoding: 'auto' });
  // Asked for while the first still runs: what that one puts back must not undo it.
  const next = prepareTxtPreferences('book', { encoding: 'big5' });
  await expect(failed).rejects.toBe(failure);
  await next;
  expect(db.prefs).toEqual({ ...before, encoding: 'big5' });
  await expect(prepareTxtPreferences('book', { encoding: 'auto' })).rejects.toBe(failure);
  expect(db.prefs).toEqual({ ...before, encoding: 'big5' });
});

it('keeps the last valid chapter preview visible during edits and invalid regex errors', async () => {
  vi.useFakeTimers();
  const last = { count: 2, first20: ['Chapter I'] };
  vi.mocked(invoke).mockResolvedValueOnce(last).mockRejectedValueOnce({ code: 'TXT_REGEX_INVALID', message: 'Invalid regex' });
  const publish = vi.fn();
  const preview = chapterPreviewDebouncer('book', publish);
  preview.edit(chapterDefaults);
  await vi.advanceTimersByTimeAsync(250);
  preview.edit({ ...chapterDefaults, chapterRegex: '[' });
  expect(publish).toHaveBeenLastCalledWith({ state: 'loading', ...last });
  await vi.advanceTimersByTimeAsync(250);
  expect(publish).toHaveBeenLastCalledWith({ state: 'error', error: REGEX_COPY, invalid: true, detail: null, ...last });
  preview.cancel();
});

it('asks for nothing with an empty pattern', async () => {
  vi.useFakeTimers();
  const publish = vi.fn();
  const preview = chapterPreviewDebouncer('book', publish);
  preview.edit({ ...chapterDefaults, chapterRegex: ' ' });
  await vi.advanceTimersByTimeAsync(300);
  expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'error', invalid: true }));
  expect(invoke).not.toHaveBeenCalled();
});
