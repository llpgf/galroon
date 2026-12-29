import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { language: 'ja-JP' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
});
import i18n, { ready } from './i18n';
import { LANGUAGES, languageName, resolveLanguage, shownLanguage } from './languages';

const words = (language: string) => i18n.getResourceBundle(language, 'translation') as Record<string, string>;
const others = LANGUAGES.map(l => l.code).filter(code => code !== 'en');
const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]).sort();

beforeAll(async () => {
  await ready;
  await i18n.loadLanguages(others);
});

describe('interface languages', () => {
  it('starts in the language of the device, with its words', () => {
    expect(i18n.language).toBe('ja');
    expect(document.documentElement.lang).toBe('ja');
    expect(i18n.t('save')).toBe('保存');
  });
  it('tells the two ways to write Chinese apart', () => {
    const asked = {
      'zh-TW': ['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant', 'zh-Hant-HK', 'zh_TW'],
      'zh-CN': ['zh-CN', 'zh', 'zh-SG', 'zh-Hans', 'zh-Hans-HK'],
      ja: ['ja', 'ja-JP'],
      en: ['en', 'en-GB', 'ko-KR', 'fr', '', 'not a language'],
    };
    for (const [language, values] of Object.entries(asked))
      for (const value of values) expect(resolveLanguage(value), value).toBe(language);
  });
  it('follows the system until a language is chosen', () => {
    const system = (...languages: string[]) =>
      vi.stubGlobal('navigator', { languages, language: languages[0] });
    try {
      for (const [first, language] of Object.entries({
        'zh-CN': 'zh-CN',
        'zh-Hans': 'zh-CN',
        'zh-SG': 'zh-CN',
        zh: 'zh-CN',
        'zh-TW': 'zh-TW',
        'zh-HK': 'zh-TW',
        'zh-MO': 'zh-TW',
        'zh-Hant': 'zh-TW',
        ja: 'ja',
        en: 'en',
        'ko-KR': 'en',
      })) {
        system(first);
        expect(shownLanguage(null), first).toBe(language);
      }
      // The next one the system names comes before English, and a choice comes before them all.
      system('ko-KR', 'ja-JP', 'en-US');
      expect(shownLanguage(null)).toBe('ja');
      expect(shownLanguage('')).toBe('ja');
      expect(shownLanguage('zh-CN')).toBe('zh-CN');
      expect(shownLanguage('en')).toBe('en');
      vi.stubGlobal('navigator', { language: 'zh-HK' });
      expect(shownLanguage(null)).toBe('zh-TW');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('names a language by its own name', () => {
    expect(languageName('zh-CN', 'en')).toBe('简体中文');
    expect(languageName('ko', 'en')).toBe('Korean');
    expect(languageName('??', 'en')).toBe('??');
  });
});

// The type check asks for every key. This asks whether what stands there is a translation.
describe.each(others)('the words in %s', language => {
  it('are all there, with every part of the sentence', () => {
    const wanted = Object.keys(words('en')).filter(key => !key.endsWith('_one'));
    expect(Object.keys(words(language)).sort()).toEqual(wanted.sort());
    for (const key of wanted) {
      const own = words(language)[key];
      expect(own.trim(), key).not.toBe('');
      // Core's own sentence stands for some codes in English; coreText.test.ts looks at those.
      if (key.startsWith('core_')) continue;
      expect(placeholders(own), key).toEqual(placeholders(words('en')[key]));
    }
  });
  it('are not left in English', () => {
    const left = Object.entries(words(language)).filter(
      ([key, own]) => own === words('en')[key] && /[a-z]{2}/i.test(own.replace(/\{\{\w+\}\}/g, '')),
    );
    // Names are the same everywhere.
    const names = /^(Galroon|VNDB|Bangumi|Steam|DLsite|Core|VNDB · |\/data\/)/;
    expect(left.filter(([, own]) => !names.test(own))).toEqual([]);
  });
});
/** Every Chinese character of a national character set; one from another way of writing is a mistake. */
function charactersOf(encoding: string, first: number[], second: number[]) {
  const decoder = new TextDecoder(encoding);
  const all = new Set<string>();
  for (const a of first)
    for (const b of second)
      for (const c of decoder.decode(Uint8Array.of(a, b))) if (/\p{Script=Han}/u.test(c)) all.add(c);
  return all;
}
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
it.each([
  ['zh-CN', charactersOf('gb18030', range(0xb0, 0xf7), range(0xa1, 0xfe))],
  ['ja', charactersOf('euc-jp', range(0xb0, 0xf4), range(0xa1, 0xfe))],
  ['zh-TW', charactersOf('big5', range(0xa4, 0xf9), [...range(0x40, 0x7e), ...range(0xa1, 0xfe)])],
])('%s is written with its own characters', (language, own) => {
  expect(own.size).toBeGreaterThan(5000);
  const foreign = Object.entries(words(language)).flatMap(([key, text]) =>
    [...text.replace(/々/g, '')]
      .filter(c => /\p{Script=Han}/u.test(c) && !own.has(c))
      .map(c => key + ' ' + c),
  );
  expect(foreign).toEqual([]);
});
