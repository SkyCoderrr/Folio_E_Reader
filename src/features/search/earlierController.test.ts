// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import type { BookSource } from '../../engine/book/BookSource';
import { BookSearcher, type TextPoint } from '../../engine/search';
import { EarlierController } from './earlierController';
import { statusText, emptyText } from './searchStatus';

/** Section numbers in the order they were read. */
let read: number[];
let broken: Set<number>;
function bookOf(bodies: string[]): BookSource {
  return {
    format: 'epub',
    metadata: { title: 'T' },
    toc: bodies.map((_, i) => ({ label: `Chapter ${i + 1}`, href: `s${i}` })),
    sections: bodies.map((b, i) => ({
      id: `s${i}`,
      size: b.length,
      createDocument: async () => {
        read.push(i);
        if (broken.has(i)) throw new Error('unreadable');
        return new DOMParser().parseFromString(`<body>${b}</body>`, 'text/html');
      },
    })),
    resolveHref: (h: string) => ({ index: Number(h.slice(1)) }),
  } as unknown as BookSource;
}

let page: TextPoint | null;
const open = vi.fn();
beforeEach(() => {
  read = [];
  broken = new Set();
  page = null;
  open.mockClear();
});
const make = (bodies: string[], maxListed?: number) =>
  new EarlierController(new BookSearcher(bookOf(bodies)), {
    open,
    position: () => page,
    progressAt: (at) => at.sectionIndex / bodies.length,
    maxListed,
  });
const done = (c: EarlierController) =>
  vi.waitFor(() => expect(c.getState().status).toBe('done'), { timeout: 4000 });
/** "role or chapter: match offsets" */
const listed = (c: EarlierController) =>
  c.getState().groups.map((g) => [g.role ?? g.chapter, ...g.hits.map((h) => h.id)].join(' '));

const BOOK = [
  '<p>Nobody here.</p>',
  '<p>A fox, and a fox again.</p>',
  '<p>No such animal.</p>',
  '<p>The fox slept.</p><p>A fox. The fox died.</p>',
  '<p>The fox is alive after all: the butler did it.</p>',
];
/** Just before "The fox died." */
const CUT = { sectionIndex: 3, charOffset: 'The fox slept.A fox. The '.length };

it('has the first appearance and the latest first, then the rest backwards', async () => {
  const c = make(BOOK);
  c.search('fox', CUT);
  await done(c);
  expect(listed(c)).toEqual(['first 1:2', 'latest 3:16', 'Chapter 4 3:4', 'Chapter 2 1:13']);
  expect(c.getState()).toMatchObject({ count: 4, listedCount: 4, failed: 0 });
  expect(statusText(c.getState())).toBe('4 mentions before 60%');
});

it('never reads, counts, quotes or paints anything from the place on', async () => {
  const c = make(BOOK);
  const seen: string[] = [];
  c.subscribe(() => seen.push(JSON.stringify(c.getState())));
  c.search('fox', CUT);
  await done(c);
  expect(read).not.toContain(4);
  expect(new Set(read).size).toBe(read.length); // and each other section once
  expect(seen.join()).not.toMatch(/died|butler|Chapter 5/);
  const latest = c.getState().groups[1]!.hits[0]!;
  expect(latest.locator.snippet).not.toMatch(/died/);
  expect(latest.excerpt.after).toBe('. The…');
  expect(await c.paragraph(latest)).toEqual({ before: 'A ', match: 'fox', after: '. The…' });
  expect(c.paintFor(3)?.others?.map((o) => o.charOffset)).toEqual([4, 16]);
  expect(c.paintFor(4)).toBeNull();
});

it('takes no match that reaches past the place', async () => {
  const c = make(['<p>石猴。石猴</p>']);
  c.search('石猴', { sectionIndex: 0, charOffset: 4 });
  await done(c);
  expect(listed(c)).toEqual(['first 0:0']);
  expect(statusText(c.getState())).toBe('1 mention before 0%');
});

it('keeps its place while the page moves; new words are looked for up to the page shown', async () => {
  const c = make(BOOK);
  c.search('fox', CUT);
  await done(c);
  page = { sectionIndex: 4, charOffset: 20 };
  c.setQuery(' FOX ');
  c.retry();
  await done(c);
  expect(c.getState().count).toBe(4);
  page = { sectionIndex: 1, charOffset: 0 }; // on a visit to an earlier place
  c.setQuery('animal');
  await done(c);
  expect(c.getState().count).toBe(1);
  page = { sectionIndex: 4, charOffset: 20 };
  c.setQuery('fox');
  await done(c);
  expect(c.getState().count).toBe(6);
});

it('steps back from the latest mention to the first, and round', async () => {
  const c = make(BOOK);
  c.search('fox', CUT);
  await done(c);
  const steps = [1, 1, 1, 1, 1, -1, -1] as const;
  for (const dir of steps) {
    c.step(dir);
    await Promise.resolve();
  }
  expect(open.mock.calls.map(([h]) => h.id)).toEqual([
    '3:16',
    '3:4',
    '1:13',
    '1:2',
    '3:16',
    '1:2',
    '1:13',
  ]);
  expect(statusText(c.getState())).toBe('3 of 4 before 60%');
});

it('Enter before anything is found opens the latest one, once', async () => {
  const c = make(BOOK);
  c.search('fox', CUT);
  c.step(1);
  await done(c);
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]![0].id).toBe('3:16');
});

it('lists a common word in parts and can step past the listed ones', async () => {
  const c = make([`<p>${'fox '.repeat(12)}</p>`, '<p>end</p>'], 3);
  c.search('fox', { sectionIndex: 1, charOffset: 0 });
  await done(c);
  expect(c.getState()).toMatchObject({ count: 12, listedCount: 5 });
  c.showMore();
  await vi.waitFor(() => expect(c.getState().listedCount).toBe(8));
  c.step(-1); // the first
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  c.step(-1); // the second, which is not listed
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  expect(open.mock.calls.map(([h]) => h.id)).toEqual(['0:0', '0:4']);
  expect(new Set(c.getState().groups.flatMap((g) => g.hits.map((h) => h.id))).size).toBe(8);
});

it('says plainly when there is nothing, and when it cannot be sure', async () => {
  const c = make(BOOK);
  c.search('fox', { sectionIndex: 1, charOffset: 2 });
  await done(c);
  expect(emptyText(c.getState())).toEqual({
    title: 'No earlier mention of “fox”',
    hint: 'It appears here for the first time.',
  });
  c.search('fox', { sectionIndex: 0, charOffset: 0 });
  await done(c);
  expect(emptyText(c.getState()).title).toBe('There is no earlier text to search');
  broken.add(1);
  const d = make(BOOK);
  d.search('fox', { sectionIndex: 2, charOffset: 0 });
  await done(d);
  expect(d.getState().failed).toBe(1);
  expect(emptyText(d.getState()).hint).toBe('Part of the earlier text could not be read.');
  broken.clear();
  d.retry();
  await vi.waitFor(() =>
    expect(d.getState()).toMatchObject({ status: 'done', count: 2, failed: 0 }),
  );
});

it('waits for the page after the text was divided anew', async () => {
  const c = make(BOOK);
  c.suspend('fox');
  c.step(1);
  expect(c.getState()).toMatchObject({ query: 'fox', status: 'searching', count: 0 });
  page = { sectionIndex: 2, charOffset: 0 };
  c.resume();
  await done(c);
  expect(c.getState().count).toBe(2);
});
