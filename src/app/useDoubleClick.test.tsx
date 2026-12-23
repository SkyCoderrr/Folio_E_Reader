// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDoubleClick } from './useDoubleClick';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const did = vi.fn<(what: string) => void>();
/** Two screens whose buttons lie at the same place, as Settings and the book under it. */
function App() {
  useDoubleClick();
  const [open, setOpen] = useState(true);
  const [icon, setIcon] = useState(0);
  return (
    <>
      {open ? (
        <header data-title-bar="">
          <button id="back" onClick={() => setOpen(false)} />
        </header>
      ) : (
        <header data-title-bar="">
          <button id="contents" onClick={() => did('contents')} onDoubleClick={() => did('dblclick')} />
        </header>
      )}
      <button id="more" onClick={() => (did('more'), setIcon(icon + 1))}>
        <svg key={icon} />
      </button>
      <label>
        Remember
        <input type="checkbox" onChange={() => did('tick')} />
      </label>
    </>
  );
}
let host: HTMLElement;
let root: Root;
beforeEach(async () => {
  did.mockClear();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<App />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
/** One press of the mouse, on what is there by then; `detail`: the how manieth in a row. */
const press = async (selector: string, detail: number) => {
  for (const type of detail === 2 ? ['mousedown', 'mouseup', 'click', 'dblclick'] : ['mousedown', 'mouseup', 'click'])
    await act(async () => {
      host.querySelector(selector)!.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail }));
    });
};
const calls = () => did.mock.calls.splice(0).map(([what]) => what);

it('the second press does nothing to what has come under the pointer', async () => {
  await press('#back', 1);
  await press('#contents', 2);
  expect(calls()).toEqual([]);
  await press('#contents', 1);
  expect(calls()).toEqual(['contents']);
});
it('a button of the title bar is pressed once, and with the keyboard as often as one likes', async () => {
  await press('#back', 1);
  await press('#contents', 1);
  await press('#contents', 2);
  expect(calls()).toEqual(['contents']);
  await act(async () => host.querySelector<HTMLElement>('#contents')!.click());
  expect(calls()).toEqual(['contents']);
});
it('any other button takes quick presses, also when its icon changes', async () => {
  await press('#more svg', 1);
  await press('#more svg', 2);
  await press('#more svg', 3);
  expect(calls()).toEqual(['more', 'more', 'more']);
});
it('a label still ticks its box each time', async () => {
  await press('label', 1);
  await press('label', 2);
  expect(calls()).toEqual(['tick', 'tick']);
});
