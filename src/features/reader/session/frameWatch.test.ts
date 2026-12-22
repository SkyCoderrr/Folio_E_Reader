// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { watchFrames } from './frameWatch';

it('attaches once per section document, also to sections loaded later, and cleans up', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const first = host.appendChild(document.createElement('iframe'));
  const stop = vi.fn();
  const attach = vi.fn(() => stop);
  const end = watchFrames(host, attach);
  expect(attach).toHaveBeenCalledTimes(1);
  first.dispatchEvent(new Event('load')); // the same document reported again
  expect(attach).toHaveBeenCalledTimes(1);
  const later = host.appendChild(document.createElement('iframe'));
  later.dispatchEvent(new Event('load'));
  expect(attach).toHaveBeenLastCalledWith(later.contentDocument, later);
  end();
  expect(stop).toHaveBeenCalledTimes(2);
  host.append(document.createElement('iframe'));
  host.lastElementChild!.dispatchEvent(new Event('load'));
  expect(attach).toHaveBeenCalledTimes(2);
  host.remove();
});
