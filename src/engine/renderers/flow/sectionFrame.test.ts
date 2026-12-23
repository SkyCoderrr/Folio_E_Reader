// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { SectionFrame, type FrameHooks } from './sectionFrame';

vi.mock('../../style/bookMarks', async (original) => ({
  ...(await original<typeof import('../../style/bookMarks')>()),
  markBookStyle: () => {
    throw new TypeError('odd markup');
  },
}));

it('a chapter whose own style cannot be read is still shown', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const frame = new SectionFrame(0, {} as FrameHooks);
  const doc = new DOMParser().parseFromString('<p>Text</p>', 'text/html');
  Object.defineProperty(doc, 'URL', { value: 'blob:chapter' });
  Object.defineProperty(frame.iframe, 'contentDocument', { value: doc });
  const loaded = frame.load('about:blank', 700, '', 'p { color: red }');
  frame.iframe.dispatchEvent(new Event('load'));
  await expect(loaded).resolves.toBe(doc);
  expect(doc.getElementById('er-style')!.textContent).toContain('red');
  expect(warn).toHaveBeenCalledOnce();
  frame.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('a middle click on a link opens no window and follows nothing', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const onLink = vi.fn();
  const frame = new SectionFrame(0, { onLink } as unknown as FrameHooks);
  const doc = new DOMParser().parseFromString('<a href="https://example.com/"><i>out</i></a><b>text</b>', 'text/html');
  Object.defineProperty(doc, 'URL', { value: 'blob:chapter' });
  Object.defineProperty(frame.iframe, 'contentDocument', { value: doc });
  void frame.load('about:blank', 700, '', '');
  frame.iframe.dispatchEvent(new Event('load'));
  const press = (type: string, selector: string) => {
    const e = new MouseEvent(type, { button: type === 'click' ? 0 : 1, bubbles: true, cancelable: true });
    doc.querySelector(selector)!.dispatchEvent(e);
    return e.defaultPrevented;
  };
  expect([press('auxclick', 'i'), press('auxclick', 'b')]).toEqual([true, false]);
  expect(onLink).not.toHaveBeenCalled();
  expect(press('click', 'i')).toBe(true);
  expect(onLink).toHaveBeenCalledWith(frame, 'https://example.com/');
  frame.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('text that goes away while it has the focus leaves it with the reading surface', () => {
  document.body.innerHTML = '<div data-reading-surface tabindex="-1"></div>';
  const surface = document.body.firstElementChild!;
  const frame = new SectionFrame(0, {} as FrameHooks);
  surface.append(frame.iframe);
  frame.iframe.focus();
  expect(document.activeElement).toBe(frame.iframe);
  frame.destroy();
  expect(document.activeElement).toBe(surface);
});
