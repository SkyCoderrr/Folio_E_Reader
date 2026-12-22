import type { Annotation, AnnotationAddArgs } from '@contract/types';

/** An annotation for tests. */
export const noteRow = (id: string, more: Partial<Annotation> = {}): Annotation => ({
  id,
  bookId: 'b'.repeat(32),
  anchor: {
    sectionIndex: 0,
    startChar: Number(id) * 10,
    endChar: Number(id) * 10 + 5,
    cfi: null,
    progress: 0.1,
    chapterTitle: 'One',
  },
  quote: `Quote ${id}`,
  prefix: '',
  suffix: '',
  color: 'amber',
  note: null,
  createdAt: Number(id),
  updatedAt: Number(id),
  ...more,
});

/** What it was, or would be, made from. */
export const addArgs = ({
  bookId,
  anchor,
  quote,
  prefix,
  suffix,
  color,
  note,
}: Annotation): AnnotationAddArgs => ({
  bookId,
  anchor,
  quote,
  prefix,
  suffix,
  color,
  note,
});
