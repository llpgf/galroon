import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { i18n as I18n } from 'i18next';
import { LANGUAGES } from '../i18n/languages';
import catalogue from './coreMessages.json';
import { coreText, errorCode } from './coreText';

let i18n: I18n;
let Refused: typeof import('./api').ApiRequestError;
beforeAll(async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { language: 'en' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
  i18n = (await import('../i18n/i18n')).default;
  Refused = (await import('./api')).ApiRequestError;
});
afterAll(() => vi.unstubAllGlobals());
const show = (text: string | null) => coreText(i18n.t.bind(i18n), text);
const partsOf = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

describe('Core messages', () => {
  it('has text in every language for every code', async () => {
    for (const { code: language } of LANGUAGES) {
      await i18n.changeLanguage(language);
      for (const [code, texts] of Object.entries(catalogue)) {
        const own = i18n.getResource(language, 'translation', `core_${code}`) as string | undefined;
        expect(own, `${code} in ${language}`).toBeTruthy();
        if (language !== 'en')
          expect(own, `${code} is not translated`).toMatch(/[\p{Script=Han}\p{Script=Hiragana}]/u);
        for (const text of texts) {
          // Every sentence is recognised, and nothing of it is left untranslated or unfilled.
          const filled = text.replace(/\{(\w+)\}/g, '<$1>');
          const shown = show(filled);
          expect(shown).not.toMatch(/\{|core_/);
          if (language === 'en') continue;
          expect(shown, text).not.toBe(filled);
          expect(partsOf(own!.replace(/\{\{(\w+)\}\}/g, '{$1}'))).toEqual(partsOf(text));
          for (const name of partsOf(text)) expect(shown).toContain(`<${name}>`);
        }
      }
    }
  });
  it('uses the code when Core sends one, whatever the sentence says', async () => {
    await i18n.changeLanguage('zh-TW');
    const refused = new Refused('Reworded in a later release: v7', 502, 'vndb_refused', { status: '502' });
    expect(refused.message).toBe('VNDB 暫時無法處理請求，請稍後再試。（502）');
    expect(refused.code).toBe('vndb_refused');
    await i18n.changeLanguage('en');
    expect(new Refused('Disk is slow', 502, 'vndb_refused').message).toBe('Disk is slow');
  });
  it('knows an older Core by its sentences', async () => {
    for (const [language, message] of [
      ['en', 'This item was changed on another device. Reload it.'],
      ['zh-TW', '這筆資料已被其他裝置修改，請重新載入'],
    ]) {
      await i18n.changeLanguage(language);
      for (const raw of [
        'This work changed. Reload before editing.',
        'Edition changed. Reload before saving.',
        'List changed. Reload from the first page.',
      ]) {
        expect(new Refused(raw, 400).message).toBe(message);
        expect(show(raw)).toBe(message);
      }
    }
    expect(show('A different source name needs review: Fate/stay night')).toBe(
      '另一個來源名稱需要確認：Fate/stay night',
    );
    expect(show('File name is not valid UTF-8 and was skipped: /source/遊戲/invalid-\ufffd.bin')).toBe(
      '檔名不是 UTF-8，已略過：/source/遊戲/invalid-\ufffd.bin',
    );
  });
  it('knows what an error is about when its text is in another language', async () => {
    await i18n.changeLanguage('zh-TW');
    const said = 'Collection or filters changed. Reload before continuing.';
    // From a Core that sends codes, and from one that does not yet.
    for (const code of ['collection_view_changed', undefined]) {
      const error = new Refused(said, 409, code);
      expect(error.message).not.toContain('changed');
      expect(errorCode(error)).toBe('collection_view_changed');
    }
    expect(errorCode(new Error('Nothing that is listed'))).toBeUndefined();
    expect(errorCode('text')).toBeUndefined();
    await i18n.changeLanguage('en');
  });
  it('shows anything else as Core wrote it', async () => {
    await i18n.changeLanguage('zh-TW');
    expect(show('Something nobody has listed')).toBe('Something nobody has listed');
    expect(new Refused('Something nobody has listed', 400, 'brand_new_code').message).toBe(
      'Something nobody has listed',
    );
    expect(show('')).toBe('');
    expect(show(null)).toBe('');
    await i18n.changeLanguage('en');
  });
});
