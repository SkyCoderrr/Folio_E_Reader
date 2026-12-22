export { BookSearcher } from './bookSearch';
export type { SearchBatch, SearchHit, SearchMatch, SearchOptions, TextPoint } from './bookSearch';
export { searchEarlier, type EarlierBatch } from './earlierSearch';
export { foldQuery, isSearchable } from './fold';
export { clearSearchHits, paintSearchHits, searchMarks, spanRange } from './highlight';
export type { MarkColors, SearchPaint, TextSpan } from './highlight';
export type { Excerpt } from './sectionIndex';
export { readingBlocks } from './sectionIndex';
