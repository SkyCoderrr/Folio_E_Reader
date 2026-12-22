// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import type { BookSource } from '../../engine/book/BookSource';
import { ReferenceShelf, textLocator, type Reference } from './reference';

const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));
vi.mock('sonner', () => ({ toast }));
beforeEach(() => vi.clearAllMocks());

const bookOf = (...bodies: string[]) =>
  ({
    format: 'txt',
    metadata: { title: 'T' },
    toc: bodies.map((_, i) => ({ label: `Chapter ${i + 1}`, href: `s${i}` })),
    sections: bodies.map((b, i) => ({
      id: `s${i}`,
      size: b.length,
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
  shelf.close();
  expect(shelf.getState().item).toBeNull();
  expect(toast.dismiss).toHaveBeenCalled();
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
  shelf.useSource(bookOf('<p>two</p>', '<p>two</p>'));
  await vi.waitFor(() => expect(shelf.getState().item?.target).toBe('lost'));
  expect(shelf.getState().item?.text).toEqual({ kind: 'passage', paragraphs: ['two'] });
});
