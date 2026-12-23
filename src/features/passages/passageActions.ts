import { toast } from 'sonner';
import type { SearchHit } from '../../engine/search';
import { copyText } from '../reader-parts/clipboard';
import type { Footnote } from '../reader-parts/footnotes';
import type { ReaderSession } from '../reader/session/ReaderSession';
import type { Passage } from './passage';
import { quotation, quotationMarkdown } from './quotation';
import { textLocator } from './reference';

export const copyFailed = () => toast.error('The text could not be copied.', { id: 'copy' });

/** Copies a passage with the book, and with the chapter and the progress of where it starts. */
async function copyQuotation(
  session: ReaderSession,
  paragraphs: readonly string[],
  at: { sectionIndex: number; charOffset: number },
  as: 'text' | 'markdown',
): Promise<void> {
  const source = { ...session.credits(), ...session.placeOf(at) };
  const text =
    as === 'markdown' ? quotationMarkdown(paragraphs, source) : quotation(paragraphs, source);
  if (!(await copyText(text))) return void copyFailed();
  toast(as === 'markdown' ? 'Copied as Markdown' : 'Copied with source', {
    id: 'copy',
    duration: 2000,
  });
}

const start = (p: Passage) => ({ sectionIndex: p.sectionIndex, charOffset: p.start });

/** What the menu on selected text and the footnotes offer beyond the page itself. */
export const passageActions = (session: ReaderSession | null) => ({
  onCopyWithSource: (passage: Passage, as: 'text' | 'markdown') =>
    void (session && copyQuotation(session, passage.paragraphs, start(passage), as)),
  onEarlier: (text: string, passage: Passage) => session?.panels.openSearch(false, text, start(passage)),
  onKeep: (passage: Passage) => {
    if (!session) return;
    const place = session.placeOf(start(passage));
    session.reference.keep({
      text: { kind: 'passage', paragraphs: passage.paragraphs },
      lang: passage.lang,
      ...place,
      target: textLocator(start(passage), place.progress),
      probe: passage.probe,
    });
  },
  onKeepNote: ({ marker, content, href }: Footnote) =>
    session?.reference.keep({
      label: marker ? `Note ${marker}` : 'Note',
      text: { kind: 'note', content },
      chapter: null,
      progress: null,
      target: { href },
    }),
});

/** The same for a match of the search; it stands for the whole paragraph it is in. */
export function hitActions(session: ReaderSession) {
  const paragraph = async (hit: SearchHit) => {
    try {
      return (await session.getState().search?.paragraph(hit)) ?? null;
    } catch (error) {
      console.warn('[reader] paragraph', error);
      toast.error('This part of the book could not be read.', { id: 'paragraph' });
      return null;
    }
  };
  return {
    onCopy: async (hit: SearchHit) => {
      const p = await paragraph(hit);
      if (p) await copyQuotation(session, [p.before + p.match + p.after], hit.locator, 'text');
    },
    onKeep: async (hit: SearchHit) => {
      const p = await paragraph(hit);
      if (!p) return;
      session.reference.keep({
        text: { kind: 'mention', excerpt: p },
        lang: session.credits().language ?? undefined,
        chapter: hit.chapter,
        progress: hit.locator.progress,
        target: hit.locator,
        probe: Array.from(p.match + p.after.replace(/…$/, '')).slice(0, 80).join(''),
      });
    },
  };
}
