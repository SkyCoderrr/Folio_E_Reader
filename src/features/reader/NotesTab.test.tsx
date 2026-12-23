// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { NO_FILTER } from '../notes/noteText';
import { noteRow } from '../notes/testRows';
import { NotesTab } from './NotesTab';
import type { ReaderSession } from './session/ReaderSession';

it('Delete goes on to the next note, and after the last one to the tab, never to nothing', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const none: ReadonlySet<string> = new Set();
  let state = {
    status: 'ready', rows: [noteRow('1'), noteRow('2')], lost: none, unsure: none, unread: none, filter: NO_FILTER, opened: null,
  };
  let tell = () => {};
  const session = {
    credits: () => ({}),
    notes: {
      subscribe: (fn: () => void) => ((tell = fn), () => undefined),
      getState: () => state,
      remove: (id: string) => {
        state = { ...state, rows: state.rows.filter((r) => r.id !== id) };
        tell();
      },
    },
  } as unknown as ReaderSession;
  document.body.innerHTML = '<button id="toc-tab-notes"></button><div></div>';
  const root = createRoot(document.querySelector('div')!);
  await act(async () => root.render(<NotesTab session={session} />));
  const press = () =>
    act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })));
  document.querySelector<HTMLElement>('[data-row="1"]')!.focus();
  await press();
  expect(document.activeElement).toBe(document.querySelector('[data-row="2"]'));
  await press();
  expect(document.body.textContent).toContain('No highlights yet');
  expect(document.activeElement).toBe(document.getElementById('toc-tab-notes'));
  await act(async () => root.unmount());
});
