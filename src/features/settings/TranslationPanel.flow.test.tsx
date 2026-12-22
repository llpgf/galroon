import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { language: 'en' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
});
const apiMock = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testHooks')).mockReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', async original => {
  const actual = await original<typeof import('react-i18next')>();
  const { hooks } = await import('../../core/testHooks');
  return {
    ...actual,
    useTranslation: () =>
      hooks.intercept ? { t: i18n.t.bind(i18n), i18n, ready: true } : actual.useTranslation(),
  };
});
vi.mock('../../core/api', () => ({ api: apiMock.api }));
import i18n from '../../i18n/i18n';
import { TranslationPanel, type TranslationSettings } from './TranslationPanel';
import { hooks, nodes, rerender, resetHooks, settle, textOf } from '../../core/testHooks';
const settings = {
  provider: 'openai',
  base_url: '',
  default_base_url: '',
  model: 'm',
  default_model: 'm',
  target_language: 'zh-TW',
  system_prompt: '',
  keep_original_names: true,
  has_api_key: true,
  configured: true,
  untranslated_works: 0,
  total_works: 1,
  untranslated_characters: 0,
  total_characters: 0,
} as TranslationSettings;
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
beforeEach(async () => {
  vi.useFakeTimers();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  vi.useRealTimers();
  resetHooks(false);
});
describe('TranslationPanel batch completion', () => {
  it('shows errors from reloading after a batch finishes instead of leaving them unhandled', async () => {
    let finished = false;
    apiMock.api.mockImplementation(async (path: string) => {
      if (path === '/translations/batch') return batch(!finished);
      if (finished) throw new Error('Settings unavailable');
      return settings;
    });
    const onChanged = vi.fn().mockRejectedValue(new Error('Refresh failed'));
    resetHooks();
    const render = () => rerender(() => nodes(TranslationPanel({ onChanged })));
    render();
    for (const effect of [...hooks.effects]) effect();
    await settle();
    render();
    const cleanups = [...hooks.effects].map(effect => effect());
    finished = true;
    await vi.advanceTimersByTimeAsync(1500);
    await settle();
    for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup();
    expect(onChanged).toHaveBeenCalledTimes(1);
    const alert = render().find(el => el.props.role === 'alert');
    expect(alert && textOf(alert)).toMatch(/Settings unavailable|Refresh failed/);
  });
});
