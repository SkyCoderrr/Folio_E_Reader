// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ListPlaces, useLongList } from './listPlaces';

let root: Root;
let host: HTMLElement;
const into = vi.fn();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Element.prototype.scrollIntoView = into;
  into.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

function List({ of, at = -1 }: { of: string; at?: number }) {
  const { list, max, onScroll } = useLongList({
    name: 'rows',
    of,
    step: 10,
    total: 100,
    at,
    current: at < 0 ? null : `${at}`,
    currentRow: () => list.current?.children[at],
  });
  return (
    <div ref={list} data-list="" onScroll={onScroll}>
      {Array.from({ length: Math.min(max, 100) }, (_, i) => (
        <p key={i}>{i}</p>
      ))}
    </div>
  );
}
const places = new Map();
const show = (props: Parameters<typeof List>[0] | null) =>
  act(() => root.render(<ListPlaces value={places}>{props && <List {...props} />}</ListPlaces>));
const list = () => host.querySelector<HTMLElement>('[data-list]')!;
const scroll = (top: number) =>
  act(() => {
    list().scrollTop = top;
    list().dispatchEvent(new Event('scroll', { bubbles: true }));
  });

it('comes back with the rows it had drawn, at the same place; other content starts at its top', () => {
  show({ of: 'fox' });
  scroll(300);
  scroll(500);
  const drawn = list().childElementCount;
  expect(drawn).toBeGreaterThan(10);
  show(null);
  show({ of: 'fox' });
  expect([list().childElementCount, list().scrollTop]).toEqual([drawn, 500]);
  show({ of: 'wolf' });
  expect([list().childElementCount, list().scrollTop]).toEqual([10, 0]);
  show(null);
  show({ of: 'fox' });
  expect(list().scrollTop).toBe(0);
});

it('shows the marked row when it is another one than before, not when the reader had scrolled away from it', () => {
  show({ of: 'deer', at: 30 });
  expect(into.mock.contexts.map((e) => (e as HTMLElement).textContent)).toEqual(['30']);
  scroll(200);
  show(null);
  show({ of: 'deer', at: 30 });
  expect(into).toHaveBeenCalledTimes(1);
  expect(list().scrollTop).toBe(200);
  show(null);
  show({ of: 'deer', at: 31 });
  expect(into).toHaveBeenCalledTimes(2);
});
