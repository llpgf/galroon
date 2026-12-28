import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { language: 'en' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
});
const updatesMock = vi.hoisted(() => ({
  readUpdates: vi.fn(),
  applyCoreUpdate: vi.fn(),
  waitForCoreRestart: vi.fn(),
  applyDesktopUpdate: vi.fn(),
}));
vi.mock('react', async original =>
  (await import('../core/testHooks')).mockReact(await original<typeof import('react')>()),
);
vi.mock('../core/api', () => ({ isDesktop: false, api: vi.fn() }));
vi.mock('./updates', async original => ({
  ...(await original<typeof import('./updates')>()),
  ...updatesMock,
}));
import i18n from '../i18n/i18n';
import { CORE_UPDATE_TIMEOUT_MS, useUpdates } from './useUpdates';
import { hooks, rerender, resetHooks, settle } from '../core/testHooks';
import type { UpdateState } from './updates';
const base: UpdateState = {
  current: '0.4.0',
  install_kind: 'standalone',
  can_self_update: true,
  enabled: true,
  checking: false,
  last_checked: null,
  last_error: null,
  update_available: true,
  latest: { version: '9.0.0', name: '', url: '', notes: '', published_at: null },
};
const downloading: UpdateState = {
  ...base,
  apply: {
    state: 'downloading',
    target_version: '9.0.0',
    downloaded_bytes: 1,
    total_bytes: 10,
  } as UpdateState['apply'],
};
function mount() {
  resetHooks();
  const render = () => rerender(() => useUpdates('core-1', '0.4.0'));
  render();
  for (const effect of [...hooks.effects]) effect();
  return render;
}
beforeEach(async () => {
  vi.useFakeTimers();
  await i18n.changeLanguage('en');
  for (const fn of Object.values(updatesMock)) fn.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  resetHooks(false);
});
describe('useUpdates apply', () => {
  it('stops waiting for a Core update that never finishes downloading and explains why', async () => {
    updatesMock.readUpdates.mockResolvedValue(downloading);
    updatesMock.applyCoreUpdate.mockResolvedValue(downloading);
    const render = mount();
    await settle();
    const applying = render().apply();
    await settle();
    expect(render().progress.phase).toBe('core_downloading');
    await vi.advanceTimersByTimeAsync(CORE_UPDATE_TIMEOUT_MS + 1000);
    await applying;
    const after = render();
    expect(after.error).toBe(
      'The Core update did not finish within 30 minutes. Check the update status in About before trying again.',
    );
    expect(after.progress.phase).toBe('idle');
    expect(updatesMock.waitForCoreRestart).not.toHaveBeenCalled();
  });
  it('follows download progress, waits for the restart and reloads the web client', async () => {
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });
    const staged: UpdateState = { ...base, apply: { ...downloading.apply!, state: 'idle' } };
    updatesMock.readUpdates.mockResolvedValueOnce(base).mockResolvedValueOnce(staged);
    updatesMock.applyCoreUpdate.mockResolvedValue(downloading);
    updatesMock.waitForCoreRestart.mockResolvedValue({
      status: 'updated',
      state: { ...base, current: '9.0.0', update_available: false },
    });
    const render = mount();
    await settle();
    const applying = render().apply();
    await vi.advanceTimersByTimeAsync(600);
    await applying;
    expect(updatesMock.applyCoreUpdate).toHaveBeenCalledWith(false);
    expect(updatesMock.waitForCoreRestart).toHaveBeenCalledWith('0.4.0', '9.0.0');
    expect(render().progress.phase).toBe('reloading');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(render().error).toBe('');
  });
  it('offers a forced retry when Core reports active background tasks', async () => {
    updatesMock.readUpdates.mockResolvedValue(base);
    updatesMock.applyCoreUpdate.mockRejectedValue(
      Object.assign(new Error('背景任務正在執行。'), { code: 'update_tasks_running' }),
    );
    const render = mount();
    await settle();
    await render().apply();
    expect(render().needsForceConfirm).toBe(true);
    expect(render().progress.phase).toBe('idle');
  });
});
