import { expect, it, vi } from 'vitest';
import type { Passage } from '../passages/passage';
import type { ReaderContext } from './readerContext';
import { selectionItems, type SelectionActions } from './selectionMenu';

const passage: Passage = { sectionIndex: 0, start: 0, end: 3, paragraphs: ['fox'], probe: 'fox' };
const context = (text: string) =>
  ({ selection: text, searchText: text, passage }) as unknown as ReaderContext;
const actions = (): Required<SelectionActions> => ({
  onCopy: vi.fn(),
  onCopyWithSource: vi.fn(),
  onEarlier: vi.fn(),
  onKeep: vi.fn(),
  onSearch: vi.fn(),
});
const labels = (...args: Parameters<typeof selectionItems>) =>
  selectionItems(...args).map((i) => ('label' in i ? i.label : '-'));

it('copies, marks, then looks elsewhere', () => {
  const markItems = () => [{ label: 'Highlight', onSelect: vi.fn() }];
  expect(labels(context('fox'), actions(), { markItems })).toEqual([
    'Copy',
    'Copy with source',
    'Copy as Markdown',
    'Highlight',
    'Earlier mentions',
    'Keep beside the page',
    'Search in book',
  ]);
});

it('does not look up a whole paragraph, and offers only what it was given', () => {
  expect(labels(context('word '.repeat(60)), actions())).toEqual([
    'Copy',
    'Copy with source',
    'Copy as Markdown',
    'Keep beside the page',
  ]);
  expect(labels(context('fox'), { onCopy: vi.fn(), onSearch: vi.fn() })).toEqual([
    'Copy',
    'Search in book',
  ]);
  expect(labels(context(''), actions())).toEqual([]);
});
