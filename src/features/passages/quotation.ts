/** Copied text with the place it comes from, set the way the language of the book sets it. */
import { bookPercent } from '../toc/bookPercent';

export interface QuotationSource {
  title: string;
  author?: string | null;
  /** The language of the book (BCP 47), where it says so. */
  language?: string | null;
  /** The chapter the quotation starts in; null when that is not known for certain. */
  chapter: string | null;
  /** 0..1, of its start; null when it is not known yet. */
  progress: number | null;
}

const HAN = /\p{Script=Han}/u;
const KANA_OR_HANGUL = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const NOBODY = /^(?:unknown(?: author)?|n\/?a|未知(?:作者)?|不詳|不详)$/i;

const oneLine = (text: string | null | undefined) => (text ?? '').replace(/\s+/gu, ' ').trim();
/** "Chapter I." — a full stop before a comma or a dot is one too many. */
const open = (text: string) => text.replace(/(?<![.。])[.。,，:：;；]$/u, '');

/** Chinese, by what the book says or, where that is wrong or missing, by what it is written in. */
export function isChinese(
  source: Pick<QuotationSource, 'title' | 'language'>,
  sample: string,
): boolean {
  const language = source.language?.toLowerCase() ?? '';
  if (/^(?:zh|yue|cmn|wuu|lzh)(?:-|$)/.test(language)) return true;
  if (/^(?:ja|ko)(?:-|$)/.test(language)) return false;
  const both = source.title + sample;
  return HAN.test(source.title) && HAN.test(sample) && !KANA_OR_HANGUL.test(both);
}

/**
 * "— Jane Austen, Pride and Prejudice, Chapter 34 · 56%", "——吴承恩《西游记》· 第十二回 · 24%".
 * `asTitle` marks the title of a western book, where Markdown can.
 */
export function attribution(
  source: QuotationSource,
  sample: string,
  asTitle: (title: string) => string = (t) => t,
  plain: (text: string) => string = (t) => t,
): string {
  const title = oneLine(source.title);
  const named = oneLine(source.author);
  // File names often carry the author: "《三体》作者：刘慈欣".
  const author = NOBODY.test(named) || title.includes(named) ? '' : named;
  const label = open(oneLine(source.chapter));
  const chapter = label === title ? '' : label;
  const percent = source.progress === null ? '' : bookPercent(source.progress);
  if (isChinese(source, sample)) {
    const authors = author.replace(/(?<=\p{Script=Han})\s*[,，;；]\s*(?=\p{Script=Han})/gu, '、');
    const book = title.startsWith('《')
      ? title
      : `《${title.replaceAll('《', '〈').replaceAll('》', '〉')}》`;
    const rest = [chapter, percent].filter(Boolean);
    const dot = book.endsWith('》') ? '· ' : ' · ';
    return `——${plain(authors)}${plain(book)}${rest.length ? dot + rest.map(plain).join(' · ') : ''}`;
  }
  const parts = [author && plain(author), asTitle(plain(open(title))), chapter && plain(chapter)];
  return `— ${parts.filter(Boolean).join(', ')}${percent && ` · ${percent}`}`;
}

export function quotation(paragraphs: readonly string[], source: QuotationSource): string {
  return [...paragraphs, attribution(source, paragraphs.join(''))].join('\n\n');
}

/** The same as a block quotation, which the source belongs to. */
export function quotationMarkdown(paragraphs: readonly string[], source: QuotationSource): string {
  return [
    ...paragraphs.map((p) => p.split('\n').map(escapeLine).join('  \n')),
    attribution(source, paragraphs.join(''), (title) => `*${title}*`, escapeText),
  ]
    .join('\n\n')
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

/** What would turn into markup, and nothing else: the text is read as it stands as well. */
export const escapeText = (text: string): string =>
  text
    .replace(/[\\`*]/g, '\\$&')
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
    .replace(/~(?=~)/g, '\\~')
    .replace(/<(?=[a-z/!?])/gi, '\\<')
    .replace(/&(?=#?\w+;)/g, '\\&')
    .replace(/\[(?=\[|[^\]]*\][([:])/g, '\\[');
/** Marks that mean something only where a line starts. */
export const escapeLine = (line: string): string =>
  escapeText(line)
    .replace(/^(?=#{1,6}(?:\s|$)|[-+](?:\s|$)|>|={2,}\s*$|-{2,}\s*$)/, '\\')
    .replace(/^(\d{1,9})(?=[.)](?:\s|$))/, '$1\\');
