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
import { type Element, hooks, nodes, resetHooks, textOf } from '../../core/testHooks';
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
    nodes(OfflineArtworkPanel({ jobs: [] }));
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

describe('OfflineArtworkPanel progress', () => {
  const below = (state: string, message = '') => {
    resetHooks();
    hooks.values[0] = {
      images: 1,
      bytes: 1,
      profiles: 1,
      job: { id: 'j', state, processed: 312, discovered: 961, errors: 2, message },
    };
    return textOf((OfflineArtworkPanel({ jobs: [] }) as Element).props.below);
  };
  it('says that a running download needs no open window', () => {
    expect(below('running')).toContain('312 / 961');
    expect(below('running')).toContain('in the background');
  });
  it('keeps showing how far a stopped download came', () => {
    expect(below('paused')).toContain('312 / 961');
    expect(below('paused')).not.toContain('in the background');
    const stopped = below(
      'interrupted',
      'Core stopped. The download continues by itself after it starts again.',
    );
    expect(stopped).toContain('312 / 961');
    expect(stopped).toContain('continues by itself');
    expect(stopped).not.toContain('retry automatically');
  });
});
