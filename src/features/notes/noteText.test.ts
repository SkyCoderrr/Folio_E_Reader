import { describe, expect, it } from 'vitest';
import { countNotes, exportName, filterNotes, notesMarkdown, notesPlain } from './noteText';
import { noteRow } from './testRows';

const at = (progress: number, chapterTitle: string | null) => ({
  sectionIndex: 0,
  startChar: 0,
  endChar: 5,
  cfi: null,
  progress,
  chapterTitle,
});
const rows = [
  noteRow('1', {
    quote: '# Not a heading\nSecond *paragraph*',
    anchor: at(0.124, 'I. The *Period*'),
  }),
  noteRow('2', {
    quote: 'Café society',
    color: 'rose',
    note: '- my list\n- of thoughts\n',
    anchor: at(0.5, 'I. The *Period*'),
  }),
  noteRow('3', { quote: '石猴出世', color: 'blue', anchor: at(0.9, null) }),
];
const book = { title: 'A  Tale_of_ Two', author: 'C. Dickens' };

describe('which highlights are shown', () => {
  it('looks in the passage, the note and the chapter, without case and accents', () => {
    const ids = (text: string) => filterNotes(rows, { text, color: null }).map((r) => r.id);
    expect(ids('cafe')).toEqual(['2']);
    expect(ids('THOUGHTS')).toEqual(['2']);
    expect(ids('period')).toEqual(['1', '2']);
    expect(ids('石猴')).toEqual(['3']);
    expect(ids('  ')).toEqual(['1', '2', '3']);
  });
  it('does not find words that only meet where the passage ends and the note begins', () => {
    expect(filterNotes(rows, { text: 'society- my', color: null })).toEqual([]);
  });
  it('takes the colour as well', () => {
    expect(filterNotes(rows, { text: 'period', color: 'rose' }).map((r) => r.id)).toEqual(['2']);
  });
});

describe('highlights as text', () => {
  it('counts in words', () => {
    expect(countNotes(1, 0)).toBe('1 highlight');
    expect(countNotes(12, 1)).toBe('12 highlights and 1 note');
  });
  it('makes a document of one book', () => {
    expect(notesMarkdown([{ book, rows }])).toBe(
      [
        '# A Tale_of\\_ Two',
        '',
        'C. Dickens',
        '',
        '## I. The \\*Period\\*',
        '',
        '> \\# Not a heading',
        '>',
        '> Second \\*paragraph\\*',
        '>',
        '> — 12% · Amber',
        '',
        '> Café society',
        '>',
        '> — 50% · Rose',
        '',
        '- my list\n- of thoughts',
        '',
        '> 石猴出世',
        '>',
        '> — 90% · Blue',
        '',
      ].join('\n'),
    );
  });
  it('keeps the lines of a note apart, and leaves what is Markdown already as it is', () => {
    const exported = (note: string) =>
      notesMarkdown([{ book, rows: [noteRow('1', { note })] }]).split('Amber\n\n')[1];
    expect(exported('床前明月光\n疑是地上霜\n\nSecond part')).toBe(
      '床前明月光  \n疑是地上霜\n\nSecond part\n',
    );
    for (const own of [
      'To do:\n- one\n- two',
      '1. one\n2. two',
      '# Title\ntext',
      '```\na\nb\n```',
      'a  \nb',
      'a\\\nb',
      '| a | b |\n| - | - |\n| 1 | 2 |',
    ])
      expect(exported(own)).toBe(`${own}\n`);
    expect(exported('Born in\n1812. He wrote')).toBe('Born in  \n1812. He wrote\n');
    expect(exported('- one\nmore of it')).toBe('- one  \nmore of it\n');
  });
  it('leaves indented code as it was typed', () => {
    const exported = (note: string) =>
      notesMarkdown([{ book, rows: [noteRow('1', { note })] }]).split('Amber\n\n')[1];
    for (const own of [
      '    alpha\n    beta',
      '\talpha\n\tbeta',
      'Look:\n\n    if x:\n        y\n\n    z\n\nAnd so on',
      '- one\n\n      in the item\n      too', // four more than the text of the item
      // Under a line that is a block of its own no empty line is needed.
      '# head\n    alpha\n  -',
      '***\n    alpha\n    beta',
      '~~~\n```\na\n~~~\n    alpha\n    beta',
    ])
      expect(exported(`\n \n${own}\n`)).toBe(`${own}\n`);
    for (const [own, code] of [
      ['Title\n===\n    alpha\n    beta', '    alpha\n    beta'],
      ['- # head\n      alpha\n      beta', '      alpha\n      beta'],
    ])
      expect(exported(own!)).toContain(`\n${code}\n`);
    // Under a line of text it is no code, nor as a paragraph of a list item.
    expect(exported('A line\n    set in\nthe end')).toBe('A line  \n    set in  \nthe end\n');
    expect(exported('1. one\n   - two\n\n     a\n     b')).toBe(
      '1. one\n   - two\n\n     a  \n     b\n',
    );
    expect(
      notesPlain([{ book, rows: [noteRow('1', { note: '\n    alpha\n    beta\n' })] }]),
    ).toContain(')\n    alpha\n    beta\n');
  });
  it('puts several books one level lower, under one title', () => {
    const text = notesMarkdown([
      { book, rows: rows.slice(0, 1) },
      { book: { title: 'B', author: null }, rows: rows.slice(1, 2) },
    ]);
    expect(text.match(/^#+ .*/gm)).toEqual([
      '# Highlights and notes',
      '## A Tale_of\\_ Two',
      '### I. The \\*Period\\*',
      '## B',
      '### I. The \\*Period\\*',
    ]);
  });
  it('copies without markup', () => {
    expect(notesPlain([{ book, rows: rows.slice(1, 2) }])).toBe(
      'A Tale_of_ Two\nC. Dickens\n\nI. The *Period*\n\n“Café society” (50%)\n- my list\n- of thoughts\n',
    );
  });
  it('names the file after the book', () => {
    expect(exportName([{ book, rows }])).toBe('A Tale_of_ Two – notes.md');
    expect(
      exportName([
        { book, rows },
        { book, rows },
      ]),
    ).toBe('Highlights and notes.md');
  });
});
