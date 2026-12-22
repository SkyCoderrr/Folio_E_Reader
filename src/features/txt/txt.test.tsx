// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { toast } from 'sonner';
import type { TxtBookPrefs } from '@contract/types';
import { invoke } from '../../ipc/commands';
import { Dialog } from '../../ui/kit';
import { ChapterDetectionDialog, type ChapterDetectionDialogProps } from './ChapterDetectionDialog';
import { TxtSettingsDialogs } from './TxtSettingsDialogs';

vi.mock('../../ipc/commands', async (original) => ({
  ...(await original<typeof import('../../ipc/commands')>()),
  invoke: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.resetAllMocks();
});

const base: ChapterDetectionDialogProps = {
  value: { chapterRegex: null, headingMaxChars: null, paragraphMode: null },
  defaults: { chapterRegex: '^第.章$', headingMaxChars: 40, paragraphMode: 'auto' },
  preview: { state: 'ok', count: 128, first20: ['第一章 重逢'] },
  onClose: () => {},
  onPreview: () => {},
  onApply: () => {},
};
function setValue(el: HTMLTextAreaElement, v: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const ta = () => document.querySelector<HTMLTextAreaElement>('textarea')!;
const btn = (t: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === t)!;
const show = (props: Partial<ChapterDetectionDialogProps> = {}) =>
  act(() => root.render(<ChapterDetectionDialog {...base} {...props} />));

it('shows the chapter count, and how much of it is listed', () => {
  show();
  expect(document.body.textContent).toContain('128 chapters found');
  expect(document.body.textContent).toContain('First 1 shown');
  show({ preview: { state: 'ok', count: 0, first20: [] } });
  expect(document.body.textContent).toContain('No chapters found');
});

it('renders the last valid count and headings alongside a regex error and where it is', () => {
  const onApply = vi.fn();
  show({ onApply });
  act(() => setValue(ta(), '['));
  btn('Apply').focus();
  const detail = 'Unclosed bracket';
  show({ onApply, preview: { ...base.preview, state: 'error', invalid: true, error: 'Invalid regex', detail } });
  expect(document.querySelector('[role=alert]')?.textContent).toBe('Invalid regexUnclosed bracket');
  expect(document.body.textContent).toContain('128 chapters');
  expect(document.querySelector('[aria-label="Detected chapters"]')?.textContent).toContain(
    base.preview.first20![0],
  );
  // Off, but still able to hold the focus: a disabled button would drop it to <body>.
  expect(btn('Apply').getAttribute('aria-disabled')).toBe('true');
  expect(btn('Apply').disabled).toBe(false);
  act(() => btn('Apply').click());
  expect(onApply).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(ta());
});

it('hides the regex error until the user edits', () => {
  const onPreview = vi.fn();
  show({ onPreview, preview: { state: 'error', invalid: true, error: 'bad' } });
  expect(document.querySelector('[role=alert]')).toBeNull();
  act(() => setValue(ta(), '^卷('));
  expect(onPreview).toHaveBeenCalledWith({
    chapterRegex: '^卷(',
    headingMaxChars: null,
    paragraphMode: null,
  });
  expect(document.querySelector('[role=alert]')!.textContent).toBe('bad');
});

it('shows why there is no preview when the pattern is not to blame, and still lets it be applied', () => {
  show({ preview: { state: 'error', error: 'The book file is missing.' } });
  expect(document.body.textContent).toContain('The book file is missing.');
  expect(ta().getAttribute('aria-invalid')).toBe('false');
  expect(btn('Apply').disabled).toBe(false);
});

it('Apply passes the edited value, also while the preview is still running', () => {
  const onApply = vi.fn();
  show({ onApply });
  act(() => setValue(ta(), '^卷.$'));
  show({ onApply, preview: { ...base.preview, state: 'loading' } });
  act(() => btn('Apply').click());
  expect(onApply).toHaveBeenCalledWith({
    chapterRegex: '^卷.$',
    headingMaxChars: null,
    paragraphMode: null,
  });
});

it('Reset to default changes the draft and its preview only', () => {
  const [onApply, onPreview, onClose] = [vi.fn(), vi.fn(), vi.fn()];
  const none = { chapterRegex: null, headingMaxChars: null, paragraphMode: null };
  show({ onApply, onPreview, onClose, value: { ...none, chapterRegex: '^卷.$' } });
  expect(ta().value).toBe('^卷.$');
  btn('Reset to default').focus();
  act(() => btn('Reset to default').click());
  expect(btn('Reset to default').disabled).toBe(true);
  expect(document.activeElement).toBe(ta());
  expect(ta().value).toBe(base.defaults.chapterRegex);
  expect(onPreview).toHaveBeenCalledWith(none);
  expect(onApply).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  act(() => btn('Apply').click());
  expect(onApply).toHaveBeenCalledWith(none);
});

const saved: TxtBookPrefs = {
  encoding: 'auto', detectedEncoding: 'gb18030', chapterRegex: null, headingMaxChars: null, paragraphMode: null,
};
const backend = (prefs: TxtBookPrefs) =>
  vi.mocked(invoke).mockImplementation((async (cmd: string) =>
    cmd === 'txt_preview_split'
      ? { count: 2, first20: ['One', 'Two'] }
      : cmd === 'txt_prepare'
        ? { detectedEncoding: 'big5' }
        : prefs) as never);
const commands = () => vi.mocked(invoke).mock.calls.map(([cmd]) => cmd as string);
const radios = () => [...document.querySelectorAll<HTMLInputElement>('input[type=radio]')];
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

it('reads the preferences without opening the book', async () => {
  backend(saved);
  await act(async () =>
    root.render(<TxtSettingsDialogs target={{ bookId: 'b', mode: 'encoding' }} onClose={() => {}} />),
  );
  expect(invoke).toHaveBeenCalledExactlyOnceWith('txt_prefs_set', { bookId: 'b', patch: {} });
  expect(commands()).not.toContain('book_open');
});

it('chooses an encoding, applies it on Apply and closes', async () => {
  backend(saved);
  const onClose = vi.fn();
  await act(async () =>
    root.render(<TxtSettingsDialogs target={{ bookId: 'b', mode: 'encoding' }} onClose={onClose} />),
  );
  expect(document.body.textContent).toContain('Detected GB18030');
  expect(document.activeElement).toBe(radios()[0]);
  expect(btn('Apply').disabled).toBe(true);
  act(() => radios()[5]!.click());
  expect(commands()).toHaveLength(1);
  await act(async () => btn('Apply').click());
  expect(invoke).toHaveBeenCalledWith('txt_prefs_set', { bookId: 'b', patch: { encoding: 'big5' } });
  expect(onClose).toHaveBeenCalledOnce();
});

it('does not call a forced encoding a detected one', async () => {
  backend({ ...saved, encoding: 'big5', detectedEncoding: 'big5' });
  await act(async () =>
    root.render(<TxtSettingsDialogs target={{ bookId: 'b', mode: 'encoding' }} onClose={() => {}} />),
  );
  expect(radios().find((r) => r.checked)?.parentElement?.textContent).toContain('Big5');
  expect(document.body.textContent).not.toContain('Detected');
});

it('opens chapter detection with what the current rules find, and keeps it open when applying fails', async () => {
  backend(saved);
  const onApply = vi.fn(async () => Promise.reject({ code: 'IO_ERROR', message: 'raw' }));
  const onClose = vi.fn();
  await act(async () =>
    root.render(
      <TxtSettingsDialogs target={{ bookId: 'b', mode: 'chapters' }} onClose={onClose} onApply={onApply} />,
    ),
  );
  await settle();
  expect(document.body.textContent).toContain('2 chapters found');
  await act(async () => btn('Apply').click());
  expect(document.querySelector('[role=alert]')?.textContent).toContain('could not be read or written');
  expect(btn('Apply').disabled).toBe(false);
  expect(onClose).not.toHaveBeenCalled();
});

const dialog = (mode: 'encoding' | 'chapters', props: object) =>
  act(async () =>
    root.render(<TxtSettingsDialogs target={{ bookId: 'b', mode }} onClose={() => {}} {...props} />),
  );
/** An apply that stays under way until it is told how it ends. */
function pending() {
  let end!: { resolve(): void; reject(e: unknown): void };
  const promise = new Promise<void>((resolve, reject) => (end = { resolve, reject }));
  return { onApply: vi.fn(() => promise), end: (how: () => void) => act(async () => how()), get: () => end };
}

it('after a failed apply the encoding the book had can be applied again', async () => {
  backend({ ...saved, encoding: 'gb18030' });
  const onApply = vi.fn(async () => Promise.reject({ code: 'TXT_DECODE_FAILED', message: 'raw' }));
  await dialog('encoding', { onApply });
  const [auto, own] = [radios()[0]!, radios().find((r) => r.checked)!];
  act(() => auto.click());
  await act(async () => btn('Apply').click());
  expect(document.querySelector('[role=alert]')?.textContent).toContain('choose its text encoding');
  act(() => own.click());
  expect(btn('Apply').disabled).toBe(false);
  onApply.mockResolvedValueOnce(undefined as never);
  await act(async () => btn('Apply').click());
  expect(onApply).toHaveBeenLastCalledWith({ encoding: 'gb18030' });
});

it.each(['encoding', 'chapters'] as const)('%s: Apply keeps the focus and works once while it runs', async (mode) => {
  backend(saved);
  const run = pending();
  await dialog(mode, { onApply: run.onApply });
  if (mode === 'encoding') act(() => radios()[5]!.click());
  btn('Apply').focus();
  await act(async () => btn('Apply').click());
  const apply = btn('Applying…');
  expect(document.activeElement).toBe(apply);
  expect(apply.disabled).toBe(false);
  expect(apply.getAttribute('aria-disabled')).toBe('true');
  await act(async () => apply.click());
  expect(run.onApply).toHaveBeenCalledOnce();
  await run.end(() => run.get().resolve());
});

it('an apply that ends after its dialog was closed leaves the next dialog alone', async () => {
  backend(saved);
  const onClose = vi.fn();
  for (const fails of [false, true]) {
    const run = pending();
    await dialog('chapters', { onApply: run.onApply, onClose });
    await act(async () => btn('Apply').click());
    await act(async () => root.render(null));
    await run.end(() => (fails ? run.get().reject({ code: 'IO_ERROR', message: 'raw' }) : run.get().resolve()));
    expect(onClose).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(fails ? 1 : 0);
  }
  expect(toast.error).toHaveBeenCalledWith('The chapter detection was not changed', {
    description: expect.stringContaining('could not be read or written'),
  });
});

it('gives the focus to the text or the list when it closes', async () => {
  backend(saved);
  const list = document.createElement('div');
  list.setAttribute('role', 'listbox');
  list.tabIndex = 0;
  document.body.append(list);
  await dialog('encoding', {});
  await act(async () => root.render(null));
  await settle();
  expect(document.activeElement).toBe(list);
});

it.each(['encoding', 'chapters'] as const)(
  '%s: the keyboard starts on the first field, however fast the preferences come',
  async (mode) => {
    const field = () => (mode === 'encoding' ? radios().find((r) => r.checked) : ta());
    const list = document.createElement('div');
    list.tabIndex = 0;
    document.body.append(list);
    for (const wait of [0, 1, 10, 'late'] as const) {
      let arrive = () => {};
      list.focus();
      vi.mocked(invoke).mockImplementation((async (cmd: string) => {
        if (cmd !== 'txt_prefs_set') return { count: 1, first20: ['One'] };
        if (wait === 'late') await new Promise<void>((r) => (arrive = r));
        else if (wait) await new Promise((r) => setTimeout(r, wait));
        return saved;
      }) as never);
      await dialog(mode, {});
      if (wait === 'late') {
        await act(async () => void (await new Promise((r) => setTimeout(r, 120))));
        // Still loading: on the dialog, not on Cancel.
        expect(document.activeElement).toBe(document.querySelector('[role=dialog]'));
        arrive();
      }
      await act(async () => void (await new Promise((r) => setTimeout(r, 120))));
      expect(document.activeElement, `after ${wait}`).toBe(field());
      await act(async () => root.render(null));
    }
  },
);

it('a field that comes just as the dialog takes the focus gets it', async () => {
  let there = false; // asked once before the content is there; the focus follows a frame later
  const initialFocus = () => {
    const field = there ? document.querySelector<HTMLElement>('input') : null;
    there = true;
    return field;
  };
  await act(async () =>
    root.render(
      <Dialog open title="T" initialFocus={initialFocus} actions={<button>Cancel</button>}>
        <input />
      </Dialog>,
    ),
  );
  await settle();
  expect(document.activeElement).toBe(document.querySelector('input'));
});

it('leaves the focus alone when the user has moved on before the preferences come', async () => {
  let answer!: (prefs: TxtBookPrefs) => void;
  vi.mocked(invoke).mockImplementation((() => new Promise((r) => (answer = r as never))) as never);
  await dialog('encoding', {});
  await settle();
  btn('Cancel').focus();
  await act(async () => answer(saved));
  await settle();
  expect(document.activeElement).toBe(btn('Cancel'));
});
