// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookSource } from '../../engine/book/BookSource';
import { divideTxt, filler } from '../../engine/book/testTxt';
import { ReferenceShelf, textLocator, type Reference } from './reference';

const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));
vi.mock('sonner', () => ({ toast }));
vi.mock('../../ui/returnFocus', () => ({ returnFocus: () => undefined }));
beforeEach(() => vi.clearAllMocks());

const bookOf = (...bodies: string[]) =>
  ({
    format: 'txt',
    metadata: { title: 'T' },
    toc: bodies.map((_, i) => ({ label: `Chapter ${i + 1}`, href: `s${i}` })),
    sections: bodies.map((b, i) => ({
      id: `s${i}`,
      size: b.replace(/<[^>]+>/g, '').length,
      createDocument: async () => new DOMParser().parseFromString(`<body>${b}</body>`, 'text/html'),
    })),
    resolveHref: (h: string) => ({ index: Number(h.slice(1)) }),
  }) as unknown as BookSource;
const passage = (text: string, probe = text): Reference => ({
  text: { kind: 'passage', paragraphs: [text] },
  chapter: 'Chapter 1',
  progress: 0.1,
  target: textLocator({ sectionIndex: 0, charOffset: 0 }, 0.1),
  probe,
});

it('holds one passage; a new one replaces it and Undo brings the old one back', () => {
  const shelf = new ReferenceShelf();
  const [a, b] = [passage('a'), passage('b')];
  shelf.keep(a);
  expect(toast).not.toHaveBeenCalled();
  shelf.keep(b);
  expect(shelf.getState().item).toBe(b);
  expect(toast).toHaveBeenCalledWith('Reference replaced', expect.anything());
  toast.mock.calls[0]![1].action.onClick();
  expect(shelf.getState().item).toBe(a);
});

it('keeps the same passage again without a word, and closes for good', () => {
  const shelf = new ReferenceShelf();
  shelf.keep(passage('a'));
  shelf.keep(passage('a'));
  expect(toast).not.toHaveBeenCalled();
  shelf.keep(passage('b'));
  shelf.close();
  expect(shelf.getState().item).toBeNull();
  // Its Undo would bring back something else than what was closed.
  expect(toast.dismiss).toHaveBeenCalledWith(toast.mock.lastCall![1].id);
});

it('finds the passage again when the text was divided anew', async () => {
  const shelf = new ReferenceShelf();
  shelf.useSource(bookOf('<p>one fox</p><p>two</p>'));
  shelf.keep(passage('two'));
  shelf.useSource(bookOf('<p>one fox</p>', '<p>and two</p>'));
  expect(shelf.getState().item).toMatchObject({ target: 'looking', progress: null });
  await vi.waitFor(() =>
    expect(shelf.getState().item).toMatchObject({
      chapter: 'Chapter 2',
      target: { sectionIndex: 1, charOffset: 4 },
    }),
  );
});

it('does not guess between two places with the same words, and keeps the text', async () => {
  const shelf = new ReferenceShelf();
  shelf.useSource(bookOf('<p>two</p>'));
  shelf.keep(passage('two'));
  shelf.useSource(bookOf('<p>one, two</p>', '<p>one, two</p>'));
  await vi.waitFor(() => expect(shelf.getState().item?.target).toBe('unsure'));
  expect(shelf.getState().item?.text).toEqual({ kind: 'passage', paragraphs: ['two'] });
});

const TALK = '<p>他說：你先回去罷。悟空道：正是。</p><p>師父道：正是。</p>';
/** The end of the first paragraph; the second ends with the same words. */
const answer: Reference = {
  ...passage('：正是。'),
  target: textLocator({ sectionIndex: 0, charOffset: 12 }, 0.1),
};
const settled = async (shelf: ReferenceShelf) => {
  await vi.waitFor(() => expect(shelf.getState().item?.target).not.toBe('looking'));
  return shelf.getState().item!.target;
};

it('tells short words from the same ones next to them by the text around them', async () => {
  const shelf = new ReferenceShelf();
  shelf.useSource(bookOf(TALK));
  shelf.keep(answer);
  shelf.useSource(bookOf(TALK)); // prepared again, and nothing has changed
  expect(await settled(shelf)).toMatchObject({ sectionIndex: 0, charOffset: 12 });
  shelf.useSource(bookOf('<p>前言</p>', `<h2>第一回</h2>${TALK}`));
  expect(await settled(shelf)).toMatchObject({ sectionIndex: 1, charOffset: 15 });
  shelf.useSource(bookOf('<p>他說：你先回去罷。悟空道：正是。</p>', '<p>師父道：正是。</p>'));
  expect(await settled(shelf)).toMatchObject({ sectionIndex: 0, charOffset: 12 });
});

describe('a chapter that is in the text twice', () => {
  const SAME = filler(250, 7);
  const MIDDLE = 'w700015 w700016';
  /** 45 characters before the end of the chapter. */
  const END = 'w700025 w700026';
  const book = (first: number) =>
    `Chapter 1\n${filler(first)}\nChapter 2\n${SAME}\nChapter 3\n${SAME}\nChapter 4\n${filler(9000, 2)}\nChapter 5\n${filler(9000, 4)}\n`;
  /** Kept in chapter 2 or 3; then the heading of chapter 2 is no longer one. */
  const divideAgain = async (
    first: number,
    { chapter = 1, words = MIDDLE, was = /^Chapter [1-4]$/, joined = false } = {},
  ) => {
    const shelf = new ReferenceShelf();
    const old = divideTxt(book(first), was);
    const text = (await old.sections[chapter]!.createDocument()).body.textContent!;
    const charOffset = text.indexOf(words);
    shelf.useSource(old);
    shelf.keep({
      ...passage(words),
      target: textLocator({ sectionIndex: chapter, charOffset }, 0.1),
    });
    const now = divideTxt(
      book(first),
      was.test('Chapter 4') ? /^Chapter [134]$/ : /^Chapter [135]$/,
      joined,
    );
    shelf.useSource(now);
    const target = await settled(shelf);
    const page = (await now.sections[0]!.createDocument()).body.textContent!;
    return { target, first: page.indexOf(words), second: charOffset };
  };
  it.each([150, 3000, 8000])(
    'is not taken for the other copy, which has its number now (%i)',
    async (before) => {
      const { target, first } = await divideAgain(before);
      expect(target).toMatchObject({ sectionIndex: 0, charOffset: first });
    },
  );
  it.each([150, 3000])(
    'is not taken for a copy that has more text after it (%i)',
    async (before) => {
      // What came after it is beyond the end of its section now, and the copy has "Chapter" there too.
      const { target, first } = await divideAgain(before, { words: END, was: /^Chapter [125]$/ });
      expect(target).toMatchObject({ sectionIndex: 0, charOffset: first });
    },
  );
  it('follows the copy it was kept from', async () => {
    const { target, second } = await divideAgain(150, { chapter: 2 });
    expect(target).toMatchObject({ sectionIndex: 1, charOffset: second });
  });
  it('is said to be uncertain when they are too close to tell them apart', async () => {
    // Lines are joined since, so many that the nearest of the two is the wrong one.
    expect((await divideAgain(20_000, { joined: true })).target).toBe('unsure');
  });
});

it('finds it again after a text in which it could not be found', async () => {
  const shelf = new ReferenceShelf();
  shelf.useSource(bookOf(TALK));
  shelf.keep(answer);
  shelf.useSource(bookOf('<p>\ufffd\ufffd\ufffd</p>')); // the wrong encoding
  expect(await settled(shelf)).toBe('lost');
  shelf.useSource(bookOf(TALK));
  expect(await settled(shelf)).toMatchObject({ sectionIndex: 0, charOffset: 12 });
});

it('finds a mark that cannot be searched for while its chapter is as it was', async () => {
  const shelf = new ReferenceShelf();
  shelf.useSource(bookOf('<p>He said nothing. *</p>'));
  shelf.keep({ ...passage('*'), target: textLocator({ sectionIndex: 0, charOffset: 17 }, 0.1) });
  shelf.useSource(bookOf('<p>He said nothing. *</p>'));
  expect(await settled(shelf)).toMatchObject({ charOffset: 17 });
  shelf.useSource(bookOf('<p>Well.</p>', '<p>He said nothing. *</p>'));
  expect(await settled(shelf)).toBe('unsure');
});

it('says where a passage went when nothing of it is on the page', () => {
  const show = vi.fn();
  const shelf = new ReferenceShelf(show);
  shelf.setInBar(true);
  shelf.keep(passage('a'));
  expect(toast).toHaveBeenCalledExactlyOnceWith('Kept as a reference', expect.anything());
  toast.mock.calls[0]![1].action.onClick();
  expect(show).toHaveBeenCalledOnce();
});
