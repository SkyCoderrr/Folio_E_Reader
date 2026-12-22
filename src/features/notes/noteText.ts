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
const HEADING = /^#{1,6}(?:[ \t]|$)/;
const RULE = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const FENCE = /^(?:`{3,}(?=[^`]*$)|~{3,})/;
/**
 * Which lines are code: between fences, or set in by four spaces or more. The latter counts only where
 * no paragraph goes on, so after an empty line or one that is a block of its own, and from where the
 * text of the list item begins that they belong to.
 */
function codeLines(lines: readonly string[]): boolean[] {
  const items: number[] = []; // where the text of each open list item begins, the innermost last
  let fence: string | null = null;
  let open = true; // code can begin here
  return lines.map((line) => {
    const text = line.trim();
    const indent = indentOf(line);
    const start = () => items.at(-1) ?? 0;
    if (fence && (!text || indent >= start())) {
      const closes = text.startsWith(fence) && !text.replaceAll(fence[0]!, '');
      if (closes && indent < start() + 4) {
        fence = null;
        open = true;
      }
      return true;
    }
    fence = null; // it ends with its list item
    if (!text) {
      open = true;
      return false;
    }
    // Under a paragraph a line of "-" makes a heading of it, and only some lists can begin.
    const under = !open && indent >= start();
    const title = under && /^(?:=+|-+)$/.test(text);
    const marker =
      title || RULE.test(text) ? null : /^\s*(?:[-*+]|(\d{1,9})[.)])(?=([ \t]+|$))/.exec(line);
    const item = marker && !(under && (!marker[2] || Number(marker[1] ?? 1) !== 1)) ? marker : null;
    const block = item || HEADING.test(text) || RULE.test(text) || FENCE.test(text);
    if (open || block) while (items.length && indent < start()) items.pop();
    const deep = indent >= start() + 4;
    if (open && deep) return true;
    if (deep && !item) return false;
    const body = item ? line.slice(item[0].length).trim() : text;
    if (item) {
      const gap = item[2]!.length;
      items.push(indent + item[0].trim().length + (gap && gap <= 4 ? gap : 1));
    }
    fence = FENCE.exec(body)?.[0] ?? null;
    open = !body || title || HEADING.test(body) || RULE.test(body);
    return fence !== null;
  });
}
/**
 * A note as Markdown: the reader's own, only that a line that ends in the note ends in the document
 * too. Markdown would run it on into the next, and a poem or a list of names would be one paragraph.
 */
function noteMarkdown(note: string): string {
  const lines = noteBody(note).split(/\r?\n/);
  const code = codeLines(lines);
  return lines
    .map((line, i) => {
      const next = lines[i + 1];
      if (code[i]) return line;
      if (!line.trim() || !next?.trim() || OWN_LINE.test(line) || OWN_LINE.test(next)) return line;
      if (RULE.test(line.trim())) return line;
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
