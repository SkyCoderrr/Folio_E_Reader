import type { EpubSectionChars } from '@contract/types';
import type { BookSource } from './BookSource';
import { readSection } from './readSection';
import { buildSectionText, sectionString } from '../renderers/flow/sectionText';
import { planTocAnchors, readTocOffsets } from '../../features/toc/tocOffsets';

/** Reuse successful measurements; only missing sections are read. Partial success is durable. */
export async function measureEpubSections(
  source: BookSource,
  cached: EpubSectionChars,
  onError: (reason: unknown) => void,
  cancelled: () => boolean,
): Promise<EpubSectionChars | null> {
  const matches = cached.sectionChars.length === source.sections.length;
  const sectionChars = matches ? [...cached.sectionChars] : source.sections.map(() => null);
  const offsets = new Map<string, number>(Object.entries(matches ? cached.tocFragmentOffsets : {}));
  const anchors = planTocAnchors(source, source.toc);
  // Let the mounted text paint first, then bound each batch so input/scrolling can run.
  let nextYield = performance.now();
  for (let i = 0; i < source.sections.length; i++) {
    if (cancelled()) return null;
    if (sectionChars[i] !== null) continue;
    if (performance.now() >= nextYield) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (cancelled()) return null;
      nextYield = performance.now() + 8;
    }
    try {
      const doc = await readSection(source, i);
      if (cancelled()) return null;
      const text = buildSectionText(doc);
      // White space around a picture is no text (sectionWeights).
      sectionChars[i] = /\S/.test(sectionString(text)) ? text.total : 0;
      readTocOffsets(anchors, i, doc, text, offsets);
    } catch (e) {
      if (cancelled()) return null;
      onError(e);
    }
  }
  if (cancelled()) return null;
  return { fileHash: cached.fileHash, sectionChars, tocFragmentOffsets: Object.fromEntries(offsets) };
}
