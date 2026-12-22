import type { BookSource } from './BookSource';

/**
 * The document of a section as the renderers show it, for everything that reads a section without
 * mounting it: measuring, search, notes. Broken XHTML parses to an error page until the section has
 * been loaded once: loading is what makes the EPUB reader fall back to HTML.
 */
export async function readSection(source: BookSource, index: number): Promise<Document> {
  const section = source.sections[index]!;
  const doc = await section.createDocument();
  if (!doc.getElementsByTagName('parsererror').length) return doc;
  await section.load();
  try {
    return await section.createDocument();
  } finally {
    section.unload();
  }
}
