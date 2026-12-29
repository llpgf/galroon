import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../core/api', () => ({ api: vi.fn() }));
import { api } from '../core/api';
import {
  readUpdates,
  checkUpdates,
  setUpdateSettings,
  shouldShowUpdate,
  skippedVersion,
  skipVersion,
  desktopSignatureProblem,
  type UpdateState,
} from './updates';
const state: UpdateState = {
  current: '0.0.2',
  install_kind: 'standalone',
  enabled: true,
  checking: false,
  last_checked: 123,
  last_error: null,
  update_available: true,
  latest: {
    version: '0.6.0',
    name: 'New release',
    url: 'https://github.com/llpgf/galroon/releases/tag/v0.6.0',
    notes: '<b>Plain text</b>',
    published_at: null,
  },
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
describe('release updates', () => {
  it('only shows an available, unskipped release', () => {
    expect(shouldShowUpdate(null, null)).toBe(false);
    expect(shouldShowUpdate({ ...state, latest: null }, null)).toBe(false);
    expect(shouldShowUpdate({ ...state, update_available: false }, null)).toBe(false);
    expect(shouldShowUpdate(state, null)).toBe(true);
    expect(shouldShowUpdate(state, '0.6.0')).toBe(false);
    expect(shouldShowUpdate(state, '0.5.0')).toBe(true);
    expect(shouldShowUpdate({ ...state, enabled: false, last_error: 'Offline' }, null)).toBe(true);
  });
  it('remembers a skipped version on this client', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    expect(skippedVersion()).toBeNull();
    skipVersion('0.6.0');
    expect(storage.get('galroon.updates.skipped')).toBe('0.6.0');
    expect(skippedVersion()).toBe('0.6.0');
  });
  it('tolerates unavailable client storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('Blocked');
      },
      setItem: () => {
        throw new Error('Blocked');
      },
    });
    expect(skippedVersion()).toBeNull();
    expect(() => skipVersion('0.6.0')).not.toThrow();
  });
  it('only calls Core routes, including manual checks with automatic checks off', async () => {
    vi.mocked(api).mockResolvedValue(state);
    expect(await readUpdates()).toEqual(state);
    expect(api).toHaveBeenLastCalledWith('/updates');
    await setUpdateSettings(false);
    expect(api).toHaveBeenLastCalledWith('/updates/settings', { enabled: false });
    await setUpdateSettings(true, 30);
    expect(api).toHaveBeenLastCalledWith('/updates/settings', { enabled: true, interval_days: 30 });
    await checkUpdates();
    expect(api).toHaveBeenLastCalledWith('/updates/check', {});
  });
  it('only installs a desktop update whose signature names its version', () => {
    // The signature published with the v0.4.0 release (trusted comment file:Galroon_0.4.0_x64-setup.exe).
    const signature =
      'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSQmhFOENYcEQxdFI0RHdlQlhzZWRKcS8wV0tkenFZcnNma2VTVGdTN1VOMENBV2RDeG8vbEdwTnA0OFV3MnZUZHl1MlhkcmlHY0pRcGlTdEVZRnI0c1h1c1A3TE1PdXdVPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk1ODYyMzM5CWZpbGU6R2Fscm9vbl8wLjQuMF94NjQtc2V0dXAuZXhlCkRYbGh1Z0dJeEphakV3SDRuVTQxTXVaSndRMm5RcFh5SWwxUDBrR2RmYk54cnAzREVXcC9ib25aM2xiNlF0YXJzZitvUnZhWjNCNlFTcFRZbk8rRENnPT0K';
    const manifest = (url: string) => ({
      version: '0.4.0',
      platforms: { 'windows-x86_64': { signature, url } },
    });
    const url = 'https://github.com/llpgf/galroon/releases/download/v0.4.0/Galroon_0.4.0_x64-setup.exe';
    expect(desktopSignatureProblem(manifest(url), '0.4.0')).toBeNull();
    expect(desktopSignatureProblem(manifest(url), '0.5.0')).toMatch(/0\.5\.0/);
    expect(desktopSignatureProblem(manifest(url.replace('0.4.0_x64', '0.5.0_x64')), '0.5.0')).not.toBeNull();
    expect(desktopSignatureProblem({ version: '0.5.0', platforms: {} }, '0.5.0')).not.toBeNull();
    expect(
      desktopSignatureProblem(
        { version: '0.5.0', platforms: { 'windows-x86_64': { signature: 'not base64!', url } } },
        '0.5.0',
      ),
    ).not.toBeNull();
  });
});
