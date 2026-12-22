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
vi.mock('../../core/api', () => ({ api: apiMock.api, bytes: (n: number) => `${n} B` }));
import i18n from '../../i18n/i18n';
import { OfflineArtworkPanel } from './OfflineArtworkPanel';
import { hooks, nodes, resetHooks } from '../../core/testHooks';
beforeEach(async () => {
  vi.useFakeTimers();
  await i18n.changeLanguage('en');
  apiMock.api.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  resetHooks(false);
});
describe('OfflineArtworkPanel polling', () => {
  it('does not start another status read while one is still in flight', async () => {
    let release!: (value: unknown) => void;
    apiMock.api.mockImplementation(
      () =>
        new Promise(resolve => {
          release = resolve;
        }),
    );
    resetHooks();
    nodes(OfflineArtworkPanel());
    const cleanup = hooks.effects[0]() as () => void;
    expect(apiMock.api).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6000);
    expect(apiMock.api).toHaveBeenCalledTimes(1);
    release({ images: 0, bytes: 0, profiles: 0, job: null });
    await vi.advanceTimersByTimeAsync(2000);
    expect(apiMock.api).toHaveBeenCalledTimes(2);
    cleanup();
  });
});
