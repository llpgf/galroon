import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ api: vi.fn(), readApi: vi.fn(), deleteApi: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-TW' } }),
}));
vi.mock('../../core/api', () => mock);
import { mount } from '../../core/testRender';
import { TranslatedDescription } from './TranslatedDescription';

// What Core keeps, one text for each language.
let kept: Record<string, string>;
const answer = (language: string) => ({
  configured: true,
  target_language: language,
  translation: kept[language]
    ? { target_lang: language, translated_text: kept[language], provider: 'openai', model: 'm', stale: false }
    : null,
  languages: Object.keys(kept),
});
const langOf = (path: string) => new URLSearchParams(path.split('?')[1]).get('lang') || 'zh-TW';
let page: ReturnType<typeof mount>;
async function open(canWrite = true, id = 'w1') {
  page = mount(
    <TranslatedDescription kind="work" id={id} sourceText="A quiet summer" spoilers canWrite={canWrite} />,
  );
  await page.settle();
}
const text = () => page.text();
beforeEach(() => {
  kept = { 'zh-TW': '安靜的夏天' };
  mock.readApi.mockReset().mockImplementation(async (path: string) => answer(langOf(path)));
  mock.api.mockReset().mockImplementation(async (_: string, { lang }: { lang: string }) => {
    kept[lang] = 'into ' + lang;
    return answer(lang);
  });
  mock.deleteApi.mockReset().mockImplementation(async (path: string) => {
    delete kept[langOf(path)];
    return { deleted: true, languages: Object.keys(kept) };
  });
});
afterEach(() => page.unmount());

describe('the language of a translation', () => {
  it('is chosen where one translates, and choosing alone translates nothing', async () => {
    await open();
    expect(text()).toContain('安靜的夏天');
    await page.type('translationPageLang', 'ja');
    expect(text()).toContain('A quiet summer');
    expect(mock.api).not.toHaveBeenCalled();
    await page.press('translateDescription');
    expect(mock.api).toHaveBeenCalledWith('/translations/work/w1', { lang: 'ja', force: false });
    expect(text()).toContain('into ja');
    expect(text()).toContain('日本語 ✓');
    // The first one is still there.
    await page.type('translationPageLang', 'zh-TW');
    expect(text()).toContain('安靜的夏天');
  });
  it('is the only one that is deleted', async () => {
    kept.ja = '静かな夏';
    await open();
    await page.type('translationPageLang', 'ja');
    await page.press('translationDelete');
    expect(mock.deleteApi).toHaveBeenCalledWith('/translations/work/w1?lang=ja');
    expect(kept).toEqual({ 'zh-TW': '安靜的夏天' });
    expect(text()).toContain('A quiet summer');
    expect(text()).not.toContain('日本語 ✓');
  });
  it('can be switched by someone who only reads, among those that are there', async () => {
    kept.ja = '静かな夏';
    await open(false);
    expect(text()).not.toContain('简体中文');
    await page.type('translationPageLang', 'ja');
    expect(text()).toContain('静かな夏');
  });
});
