// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { buildSectionText } from '../renderers/flow/sectionText';
import { paintSearchHits } from '../search';
import { noteMarks } from './colors';
import { clearNotes, paintNotes, visiblePieces, type NoteSpan } from './paint';

const span = (id: string, startChar: number, endChar: number, color: NoteSpan['color'] = 'amber', noted = false): NoteSpan => ({
  id, startChar, endChar, color, noted,
});
const marks = noteMarks({ background: '#ffffff', text: '#000000' });

function mount(body: string) {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const doc = frame.contentDocument!;
  doc.body.innerHTML = body;
  const highlights = new Map<string, { ranges: Range[]; priority: number }>();
  Object.assign(frame.contentWindow!, {
    CSS: { highlights },
    Highlight: class {
      ranges: Range[];
      priority = 0;
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    },
  });
  return { doc, text: buildSectionText(doc), highlights, painted: (name: string) => highlights.get(name)?.ranges.map(String) };
}

it('shows the shortest highlight on top, and the newest of two of one length', () => {
  const pieces = visiblePieces([span('1', 0, 20), span('2', 5, 10, 'blue'), span('3', 5, 10, 'rose')]);
  expect(pieces.map((p) => [p.startChar, p.endChar, p.color])).toEqual([[0, 5, 'amber'], [5, 10, 'rose'], [10, 20, 'amber']]);
});
it('keeps a highlight in one piece where a longer one starts or ends inside it', () => {
  const pieces = visiblePieces([span('1', 0, 10), span('2', 8, 12, 'blue')]);
  expect(pieces.map((p) => [p.startChar, p.endChar])).toEqual([[0, 8], [8, 12]]);
  expect(visiblePieces([span('1', 0, 4), span('2', 6, 8)])).toHaveLength(2);
});
it('paints each colour, and a line under what has a note', () => {
  const m = mount('<p>one two <b>three</b> four</p>');
  paintNotes(m.doc, m.text, [span('1', 0, 3), span('2', 4, 13, 'blue', true)], marks);
  expect(m.painted('folio-note-amber')).toEqual(['one']);
  expect(m.painted('folio-note-blue')).toEqual(['two three']);
  expect(m.painted('folio-noted-blue')).toEqual(['two three']);
  expect(m.painted('folio-noted-amber')).toBeUndefined();
  expect(m.doc.getElementById('er-notes')!.textContent).toContain(marks.blue.line);
  expect(m.doc.body.innerHTML).toBe('<p>one two <b>three</b> four</p>');
});
it('writes the text of each colour as that colour needs it', () => {
  const m = mount('<p>one two three</p>');
  const grey = noteMarks({ background: '#ffffff', text: '#ffff00' });
  paintNotes(m.doc, m.text, [span('1', 0, 3), span('2', 4, 7, 'rose')], grey);
  const css = m.doc.getElementById('er-notes')!.textContent;
  for (const c of ['amber', 'rose'] as const)
    expect(css).toContain(`background-color: ${grey[c].fill}; color: ${grey[c].ink};`);
  expect(grey.amber.ink).not.toBe(grey.rose.ink);
});
it('stays below the marks of a search, and leaves them alone', () => {
  const m = mount('<p>one two three</p>');
  const colors = { current: 'red', others: 'red', underline: 'red', ink: 'red', othersInk: 'red' };
  paintSearchHits(m.doc, { current: { charOffset: 0, length: 3 }, others: [{ charOffset: 4, length: 3 }], colors });
  paintNotes(m.doc, m.text, [span('1', 0, 13)], marks);
  const { priority } = m.highlights.get('folio-note-amber')!;
  for (const name of ['folio-search-current', 'folio-search-other'])
    expect(m.highlights.get(name)!.priority).toBeGreaterThan(priority);
  clearNotes(m.doc);
  expect([...m.highlights.keys()].sort()).toEqual(['folio-search-current', 'folio-search-other']);
  expect(m.doc.getElementById('er-notes')).toBeNull();
});
