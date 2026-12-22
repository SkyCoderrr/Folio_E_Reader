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

/**
 * One document for all of it: a heading for each book and chapter, each passage as a quotation with
 * its place and colour under it, and then the note. The note is the reader's own text and may hold
 * Markdown, so it is left as it was typed.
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
        if (note) out.push(note.trim());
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
              [`“${paragraphs(quote).join('\n')}” (${bookPercent(anchor.progress)})`, note?.trim()]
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
