/** Highlights and notes as text: which of them are shown, and how they leave the app. */
import type { AnnotatedBook, Annotation, AnnotationColor } from '@contract/types';
import { foldQuery } from '../../engine/search';
import { foldText } from '../../engine/search/fold';
import { escapeLine, escapeText } from '../passages/quotation';
import { bookPercent } from '../toc/bookPercent';

export const COLOR_NAMES: Record<AnnotationColor, string> = {
  amber: 'Amber',
  green: 'Green',
  blue: 'Blue',
  rose: 'Rose',
};

export interface NoteFilter {
  text: string;
  color: AnnotationColor | null;
}
export const NO_FILTER: NoteFilter = { text: '', color: null };
export const isFiltered = ({ text, color }: NoteFilter): boolean =>
  color !== null || foldQuery(text) !== '';

const folded = new WeakMap<Annotation, string>();
/** What a search looks at: the passage, the note and the chapter. */
function foldedRow(row: Annotation): string {
  let text = folded.get(row);
  if (text === undefined) {
    text = [row.quote, row.note, row.anchor.chapterTitle]
      .map((t) => (t ? foldText(t).text : ''))
      .join('\n');
    folded.set(row, text);
  }
  return text;
}
export function filterNotes(
  rows: readonly Annotation[],
  filter: NoteFilter,
): readonly Annotation[] {
  if (!isFiltered(filter)) return rows;
  const words = foldQuery(filter.text);
  return rows.filter(
    (r) => (!filter.color || r.color === filter.color) && (!words || foldedRow(r).includes(words)),
  );
}

/** "12 highlights and 3 notes", "1 highlight": a note always has its highlight. */
export function countNotes(highlights: number, notes: number): string {
  const n = (count: number, one: string) =>
    `${count.toLocaleString()} ${count === 1 ? one : `${one}s`}`;
  return n(highlights, 'highlight') + (notes ? ` and ${n(notes, 'note')}` : '');
}
export const countRows = (rows: readonly Annotation[]): string =>
  countNotes(rows.length, rows.filter((r) => r.note !== null).length);

export interface NotesOfBook {
  book: Pick<AnnotatedBook, 'title' | 'author'>;
  rows: readonly Annotation[];
}

const paragraphs = (text: string) =>
  text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const inChapters = (rows: readonly Annotation[]) => {
  const parts: { chapter: string | null; rows: Annotation[] }[] = [];
  for (const row of rows) {
    const chapter = row.anchor.chapterTitle;
    if (parts.length && parts.at(-1)!.chapter === chapter) parts.at(-1)!.rows.push(row);
    else parts.push({ chapter, rows: [row] });
  }
  return parts;
};

/** Without the empty lines around it. The spaces its first line begins with belong to it: they can mean code. */
const noteBody = (note: string) => note.replace(/^(?:[^\S\n]*\n)+/, '').trimEnd();

const LIST_ITEM = /^ {0,3}(?:[-*+]|(\d{1,9})[.)])[ \t]/;
/** Headings, quotations, tables and code: they end at the line, or show their lines as they are. */
const OWN_LINE = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|\||```|~~~)/;
/** The columns a line is set in: a tab goes to the next fourth one. */
function indentOf(line: string): number {
  let columns = 0;
  for (const c of line) {
    if (c === ' ') columns++;
    else if (c === '\t') columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}
/**
 * Which lines are code because they are set in by four spaces or more. That counts only after an
 * empty line, and from where the text of the list item begins that they belong to.
 */
function indentedCode(lines: readonly string[]): boolean[] {
  const items: number[] = []; // where the text of each open list item begins, the innermost last
  let open = true; // code can begin here
  return lines.map((line) => {
    if (!line.trim()) {
      open = true;
      return false;
    }
    const indent = indentOf(line);
    const marker = /^\s*(?:[-*+]|\d{1,9}[.)])(?=([ \t]+))/.exec(line);
    if (open || marker) while (items.length && indent < items.at(-1)!) items.pop();
    if (open && indent >= (items.at(-1) ?? 0) + 4) return true;
    open = false;
    if (marker) {
      const mark = marker[0].trim().length;
      items.push(indent + mark + (marker[1]!.length > 4 ? 1 : marker[1]!.length));
    }
    return false;
  });
}
/**
 * A note as Markdown: the reader's own, only that a line that ends in the note ends in the document
 * too. Markdown would run it on into the next, and a poem or a list of names would be one paragraph.
 */
function noteMarkdown(note: string): string {
  const lines = noteBody(note).split(/\r?\n/);
  const indented = indentedCode(lines);
  let fenced = false;
  return lines
    .map((line, i) => {
      const next = lines[i + 1];
      if (!indented[i] && /^ {0,3}(?:```|~~~)/.test(line)) fenced = !fenced;
      if (fenced || indented[i]) return line;
      if (!line.trim() || !next?.trim() || OWN_LINE.test(line) || OWN_LINE.test(next)) return line;
      const item = LIST_ITEM.exec(next);
      // A list begins under a line of text only at 1.
      if (item && (!item[1] || Number(item[1]) === 1 || LIST_ITEM.test(line))) return line;
      return / {2}$|\\$/.test(line) ? line : `${line.trimEnd()}  `;
    })
    .join('\n');
}

/**
 * One document for all of it: a heading for each book and chapter, each passage as a quotation with
 * its place and colour under it, and then the note. That is the reader's own text and may hold
 * Markdown, so nothing in it is escaped.
 */
export function notesMarkdown(books: readonly NotesOfBook[]): string {
  const many = books.length > 1;
  const out: string[] = many ? ['# Highlights and notes'] : [];
  for (const { book, rows } of books) {
    out.push(`${many ? '##' : '#'} ${escapeText(oneLine(book.title))}`);
    if (book.author) out.push(escapeText(oneLine(book.author)));
    for (const part of inChapters(rows)) {
      if (part.chapter) out.push(`${many ? '###' : '##'} ${escapeText(oneLine(part.chapter))}`);
      for (const { quote, note, color, anchor } of part.rows) {
        out.push(
          [
            ...paragraphs(quote).map(escapeLine),
            `— ${bookPercent(anchor.progress)} · ${COLOR_NAMES[color]}`,
          ]
            .map((p) => `> ${p}`)
            .join('\n>\n'),
        );
        if (note) out.push(noteMarkdown(note));
      }
    }
  }
  return `${out.join('\n\n')}\n`;
}

/** The same to paste into anything: no markup. */
export function notesPlain(books: readonly NotesOfBook[]): string {
  return (
    books
      .map(({ book, rows }) =>
        [
          [oneLine(book.title), book.author && oneLine(book.author)].filter(Boolean).join('\n'),
          ...inChapters(rows).flatMap((part) => [
            ...(part.chapter ? [oneLine(part.chapter)] : []),
            ...part.rows.map(({ quote, note, anchor }) =>
              [
                `“${paragraphs(quote).join('\n')}” (${bookPercent(anchor.progress)})`,
                note && noteBody(note),
              ]
                .filter(Boolean)
                .join('\n'),
            ),
          ]),
        ].join('\n\n'),
      )
      .join('\n\n\n') + '\n'
  );
}

export const exportName = (books: readonly NotesOfBook[]): string =>
  `${books.length === 1 ? `${oneLine(books[0]!.book.title)} – notes` : 'Highlights and notes'}.md`;
