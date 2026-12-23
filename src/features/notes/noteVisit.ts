/** The highlight that the book just opened was opened at; the reader goes there. */
let visit: { bookId: string; id: string } | null = null;

export const visitNote = (bookId: string, id: string): void => void (visit = { bookId, id });
/** Once: opened again by itself, the book opens where it was left. */
export function takeNoteVisit(bookId: string): string | null {
  const id = visit?.bookId === bookId ? visit.id : null;
  visit = null;
  return id;
}
