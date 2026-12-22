import { describe, expect, it } from 'vitest';
import {
  attribution,
  isChinese,
  quotation,
  quotationMarkdown,
  type QuotationSource,
} from './quotation';

const austen: QuotationSource = {
  title: 'Pride and Prejudice',
  author: 'Jane Austen',
  language: 'en',
  chapter: 'Chapter 34',
  progress: 0.561,
};
const journey: QuotationSource = {
  title: '西游记',
  author: null,
  language: 'zh-Hans',
  chapter: '第十二回',
  progress: 0.24,
};

describe('attribution', () => {
  it('is set as the language of the book sets it', () => {
    expect(attribution(austen, 'x')).toBe('— Jane Austen, Pride and Prejudice, Chapter 34 · 56%');
    expect(attribution(journey, '猴')).toBe('——《西游记》· 第十二回 · 24%');
    expect(attribution({ ...journey, author: '吴承恩' }, '猴')).toBe(
      '——吴承恩《西游记》· 第十二回 · 24%',
    );
  });
  it('leaves out what is not known', () => {
    const bare = { ...austen, chapter: null, progress: null };
    expect(attribution({ ...bare, author: 'Unknown' }, 'x')).toBe('— Pride and Prejudice');
    expect(attribution({ ...bare, chapter: 'Pride and Prejudice' }, 'x')).toBe(
      '— Jane Austen, Pride and Prejudice',
    );
    expect(attribution({ ...journey, author: '未知', chapter: null, progress: null }, '猴')).toBe(
      '——《西游记》',
    );
  });
  it('never doubles punctuation, title marks or the author', () => {
    expect(attribution({ ...austen, chapter: ' CHAPTER  I. ' }, 'x')).toContain(
      'Prejudice, CHAPTER I · 56%',
    );
    expect(attribution({ ...austen, chapter: 'And then…' }, 'x')).toContain('And then… · 56%');
    expect(attribution({ ...journey, title: '《三体》作者：刘慈欣', author: '刘慈欣' }, '猴')).toBe(
      '——《三体》作者：刘慈欣 · 第十二回 · 24%',
    );
    expect(attribution({ ...journey, title: '读《资治通鉴》' }, '猴')).toMatch(
      /^——《读〈资治通鉴〉》· /,
    );
    expect(attribution({ ...journey, author: '刘慈欣, 王晋康' }, '猴')).toMatch(
      /^——刘慈欣、王晋康《/,
    );
  });
});

it('knows a Chinese book also when it says something else', () => {
  expect(isChinese({ title: '西游记', language: null }, '石猴')).toBe(true);
  expect(isChinese({ title: '西游记', language: 'en' }, '石猴')).toBe(true);
  expect(isChinese({ title: 'Journey', language: 'zh-CN' }, '石猴')).toBe(true);
  expect(isChinese({ title: '東京物語', language: 'ja' }, '東京')).toBe(false);
  expect(isChinese({ title: '東京物語', language: null }, '東京の')).toBe(false);
  expect(isChinese({ title: '论语 (The Analects)', language: 'en' }, 'The Master said')).toBe(
    false,
  );
});

it('keeps paragraphs and lines', () => {
  expect(quotation(['One', 'Two\nThree'], austen)).toBe(
    'One\n\nTwo\nThree\n\n— Jane Austen, Pride and Prejudice, Chapter 34 · 56%',
  );
});

describe('Markdown', () => {
  it('is one block quotation with its source', () => {
    expect(quotationMarkdown(['One', 'Two\nThree'], austen)).toBe(
      '> One\n>\n> Two  \n> Three\n>\n> — Jane Austen, *Pride and Prejudice*, Chapter 34 · 56%',
    );
    expect(quotationMarkdown(['猴'], journey)).toBe('> 猴\n>\n> ——《西游记》· 第十二回 · 24%');
  });
  it('escapes what would be markup, and leaves the rest as it is', () => {
    const line = (text: string) => quotationMarkdown([text], austen).split('\n')[0]!.slice(2);
    expect(line('a *b* `c` _d_ snake_case')).toBe('a \\*b\\* \\`c\\` \\_d\\_ snake_case');
    expect(line('# one')).toBe('\\# one');
    expect(line('1. one')).toBe('1\\. one');
    expect(line('- one - two')).toBe('\\- one - two');
    expect(line('[Illustration] [a](b) <b> 1 < 2 &amp; R&D')).toBe(
      '[Illustration] \\[a](b) \\<b> 1 < 2 \\&amp; R&D',
    );
    expect(line('It cost 3.50 (or #4) — fine!')).toBe('It cost 3.50 (or #4) — fine!');
  });
});
