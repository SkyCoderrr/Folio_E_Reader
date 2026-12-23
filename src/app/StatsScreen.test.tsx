// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { StatsScreen } from './StatsScreen';
import { invoke } from '../ipc/commands';
import { statsRange } from './statsModel';
import { DEFAULT_ORDER } from '../features/stats/booksOrder';
import { here, useNavigation } from '../state/navigation';
import { useSettings } from '../state/settingsStore';
vi.mock('../ipc/commands', async (original) => ({
  ...(await original<typeof import('../ipc/commands')>()),
  invoke: vi.fn(),
}));
vi.mock('../ui/TitleBar', () => ({
  TitleBar: ({ leading, title }: { leading: React.ReactNode; title: React.ReactNode }) => (
    <header>
      {leading}
      {title}
    </header>
  ),
}));
const host = document.createElement('div');
const root = createRoot(host);
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(async () => {
  await act(async () => root.render(null));
  vi.resetAllMocks();
});
it('queries all reading and opens the book from the mapped table', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd: string) =>
    cmd === 'library_list'
      ? []
      : ({
          days: [],
          books: [
            {
              bookId: 'alice',
              title: 'Alice',
              activeMs: 60000,
              chars: 200,
              progress: 0.4,
              lastReadAt: null,
              charsPerMin: null,
              finished: false,
            },
          ],
          totals: { activeMs: 60000, chars: 200 },
        } as never),
  );
  useNavigation.setState({ screen: { kind: 'stats' } });
  await act(async () => root.render(createElement(StatsScreen)));
  expect(invoke).toHaveBeenCalledWith('stats_query', statsRange());
  expect(host.querySelectorAll('[data-slot="bar"]')).toHaveLength(30);
  const alice = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Alice')!;
  await act(async () => alice.click());
  expect(invoke).toHaveBeenCalledWith('book_open', { bookId: 'alice' });
  // Back brings it as it was, with the keyboard on the book.
  const { screen } = useNavigation.getState();
  expect(screen).toMatchObject({ kind: 'stats', kept: { bookId: 'alice', order: DEFAULT_ORDER } });
  document.body.append(host);
  await act(async () => root.render(null));
  await act(async () => root.render(createElement(StatsScreen, { kept: { bookId: 'alice', order: { column: 'title', dir: 'asc' }, top: 0 } })));
  expect(document.activeElement?.textContent).toBe('Alice');
  expect(host.querySelector('th[aria-sort]')?.textContent).toBe('Title');
  host.remove();
  await act(async () =>
    (host.querySelector('[aria-label="Back to library"]') as HTMLElement).click(),
  );
  expect(here()).toBe('library');
});
const none = { days: [], books: [], totals: { activeMs: 0, chars: 0 } };
const render = () => {
  useNavigation.setState({ screen: { kind: 'stats' } });
  return act(async () => root.render(createElement(StatsScreen)));
};
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === name);

it('keeps the title bar while loading and on failure, and can try again', async () => {
  let fail!: (e: unknown) => void;
  vi.mocked(invoke).mockImplementation((cmd: string) =>
    cmd === 'stats_query'
      ? new Promise<never>((_, reject) => (fail = reject))
      : (Promise.resolve([]) as Promise<never>),
  );
  await render();
  expect(host.querySelector('h1')?.textContent).toBe('Reading stats');
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Loading reading stats…');
  await act(async () => fail(new Error('private detail')));
  expect(host.querySelector('header h1')).not.toBeNull();
  const alert = host.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain('Something went wrong. Please try again.'); // #10: no raw message
  expect(alert.textContent).not.toContain('private');
  vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === 'stats_query' ? none : []) as never);
  await act(async () => button('Try again')!.click());
  expect(host.querySelector('[data-slot="stats-empty"]')).not.toBeNull();
  await act(async () =>
    (host.querySelector('[aria-label="Back to library"]') as HTMLElement).click(),
  );
  expect(here()).toBe('library');
});

it('takes focus', async () => {
  document.body.append(host);
  vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === 'stats_query' ? none : []) as never);
  await render();
  expect(document.activeElement?.tagName).toBe('MAIN');
  host.remove();
});

it('says when tracking is off and turns it on', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === 'stats_query' ? none : []) as never);
  const patch = vi.fn();
  const before = useSettings.getState();
  const stats = { ...before.settings.stats, enabled: false };
  useSettings.setState({ settings: { ...before.settings, stats }, patch });
  await render();
  expect(host.textContent).toContain('Reading stats are off');
  await act(async () => button('Turn on')!.click());
  expect(patch).toHaveBeenCalledWith({ stats: { enabled: true } });
  await act(async () => useSettings.setState({ settings: before.settings, patch: before.patch }));
  expect(host.textContent).not.toContain('Reading stats are off');
});

it('gives the focus to the open book when it closes', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === 'stats_query' ? none : []) as never);
  document.body.append(host);
  const text = document.createElement('div');
  text.dataset.readingSurface = '';
  text.tabIndex = -1;
  document.body.append(text);
  await render();
  await act(async () => root.render(null));
  await act(async () => void (await new Promise((r) => setTimeout(r, 40))));
  expect(document.activeElement).toBe(text);
  text.remove();
  host.remove();
});
