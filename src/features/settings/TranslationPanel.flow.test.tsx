import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
    i18n: { language: 'ja' },
  }),
}));
vi.mock('../../core/api', () => ({ api: mock.api }));
import { mount, textOf } from '../../core/testRender';
import { TranslationPanel, type TranslationSettings } from './TranslationPanel';

const settings: TranslationSettings = {
  provider: 'openai',
  base_url: '',
  default_base_url: 'https://api.openai.com/v1/',
  model: 'gpt-4o-mini',
  default_model: 'gpt-4o-mini',
  target_language: 'zh-TW',
  system_prompt: '',
  keep_original_names: true,
  has_api_key: true,
  configured: true,
  untranslated_works: 0,
  total_works: 3,
  untranslated_characters: 2,
  total_characters: 5,
};
const batch = (running: boolean) => ({
  running,
  total: 1,
  translated: 1,
  failed: 0,
  skipped: 0,
  current_title: null,
  last_error: null,
  started_at: null,
  finished_at: null,
});
const posted = (path: string) =>
  mock.api.mock.calls.filter(([p, body]) => p === path && body !== undefined).map(([, body]) => body);
let page: ReturnType<typeof mount>;
async function open(onChanged = async () => {}) {
  page = mount(<TranslationPanel onChanged={onChanged} />);
  await page.settle();
}
beforeEach(() => {
  vi.useFakeTimers();
  mock.api.mockReset();
  mock.api.mockImplementation(async (path: string, body?: object) =>
    path === '/translations/batch' ? batch(false) : { ...settings, ...body },
  );
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
});
describe('translation settings', () => {
  it('changes one choice without touching the rest', async () => {
    await open();
    await page.type('translationTargetLang', 'en');
    await page.toggle('translationKeepOriginalNames', false);
    expect(posted('/translation/settings')).toEqual([
      { target_language: 'en' },
      { keep_original_names: false },
    ]);
  });
  it('keeps a language that was set, and starts with that of the interface when none was', async () => {
    await open();
    expect(page.field('translationTargetLang').props.value).toBe('zh-TW');
    page.unmount();
    mock.api.mockImplementation(async (path: string, body?: object) =>
      path === '/translations/batch'
        ? batch(false)
        : { ...settings, configured: false, target_language_set: !!body, ...body },
    );
    mock.api.mockClear();
    await open();
    expect(page.field('translationTargetLang').props.value).toBe('ja');
    // Looking at it changes nothing. The first thing that is saved takes the language along, later ones do not.
    expect(posted('/translation/settings')).toEqual([]);
    await page.press('setUp');
    await page.press('save');
    await page.toggle('translationKeepOriginalNames', false);
    expect(posted('/translation/settings')).toEqual([
      expect.objectContaining({ provider: 'openai', target_language: 'ja' }),
      { keep_original_names: false },
    ]);
  });
  it('says what it translates into before it starts, and a new language starts nothing', async () => {
    await open();
    expect(page.text()).toContain('"language":"繁體中文","model":"gpt-4o-mini"');
    await page.type('translationTargetLang', 'zh-CN');
    expect(page.text()).toContain('"language":"简体中文"');
    expect(posted('/translations/batch')).toEqual([]);
  });
  it('sends a key only when one was typed and never shows a saved one', async () => {
    await open();
    await page.press('change');
    const key = page.field('translationApiKey');
    expect([key.props.type, key.props.value]).toEqual(['password', '']);
    await page.type('translationModel', '');
    await page.press('save');
    expect(posted('/translation/settings')[0]).toEqual({
      provider: 'openai',
      base_url: '',
      model: 'gpt-4o-mini',
      system_prompt: '',
    });
    await page.press('change');
    await page.type('translationApiKey', ' secret ');
    await page.press('translationTest');
    expect(posted('/translation/test')[0]).toMatchObject({ api_key: 'secret', target_language: 'zh-TW' });
    await page.press('translationClearKey');
    expect(posted('/translation/settings')[1]).toEqual({ clear_api_key: true });
  });
  it('translates only what is missing unless asked to redo everything', async () => {
    await open();
    expect(page.button(/^translationBatchStartWorks/).props.disabled).toBe(true);
    await page.press(/^translationBatchStartCharacters/);
    await page.toggle('translationBatchForce', true);
    await page.press('translationBatchStartWorks:{"count":3}');
    expect(posted('/translations/batch')).toEqual([
      { scope: 'characters', force: false },
      { scope: 'works', force: true },
    ]);
  });
  it('shows errors from reloading after a batch finishes instead of leaving them unhandled', async () => {
    let finished = false;
    mock.api.mockImplementation(async (path: string) => {
      if (path === '/translations/batch') return batch(!finished);
      if (finished) throw new Error('Settings unavailable');
      return settings;
    });
    const onChanged = vi.fn().mockRejectedValue(new Error('Refresh failed'));
    await open(onChanged);
    finished = true;
    await vi.advanceTimersByTimeAsync(1500);
    await page.settle();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(page.role('alert').map(textOf).join()).toMatch(/Settings unavailable|Refresh failed/);
  });
});
