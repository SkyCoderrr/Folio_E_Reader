/** A highlight that a book is about to be opened for (the Notes screen); the reader goes there. */
let visit: { bookId: string; id: string } | null = null;

export const visitNote = (bookId: string, id: string): void => void (visit = { bookId, id });
export const cancelNoteVisit = (): void => void (visit = null);
/** Once: opened again by itself, the book opens where it was left. */
export function takeNoteVisit(bookId: string): string | null {
  const id = visit?.bookId === bookId ? visit.id : null;
  visit = null;
  return id;
}
