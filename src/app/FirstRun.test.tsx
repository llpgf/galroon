import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mockApi = vi.hoisted(() => ({
  api: vi.fn(),
  coreHealth: vi.fn(),
  folder: vi.fn(),
  restoreCore: vi.fn(),
  desktop: true,
  isLocalDesktop: () => mockApi.desktop,
  bytes: (n: number) => `${n} B`,
  ApiRequestError: class extends Error {
    constructor(
      message: string,
      public status: number,
      public code?: string,
    ) {
      super(message);
    }
  },
}));
vi.mock('react', async original =>
  (await import('../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
  }),
}));
vi.mock('../core/api', () => mockApi);
import { mount, textOf } from '../core/testRender';
import { FirstRun, type RestoreCandidatesResponse, type RestoreInspectResponse } from './FirstRun';

const sampleCandidates: RestoreCandidatesResponse = {
  searched: ['/backups'],
  candidates: [
    {
      path: '/backups/Galroon-backup-2026',
      name: 'Galroon-backup-2026',
      created: 1760587200,
      version: 4,
      mode: 'full',
      origin: 'scheduled',
      bytes: 1024,
      sha256: 'deadbeef',
      schema: 52,
      has_artwork: true,
      artwork_bytes: 2048,
      library: { id: 'lib-1', name: 'Main Archive', revision: 3 },
      spki_fingerprint: 'sha256:SPKI-FULL',
      core_version: '0.1.0',
    },
  ],
};
const fullInspect: RestoreInspectResponse = {
  path: '/backups/Galroon-backup-2026',
  manifest: { version: 4 },
  mode: 'full',
  origin: 'scheduled',
  sha256: 'deadbeef',
  schema: 52,
  works: 42,
  resources: 50,
  files: 300,
  roots: 2,
  spki_fingerprint: 'sha256:SPKI-FULL',
  device_id: 'dev-orig',
  requires_original_offline: true,
  network_address: '192.168.50.154',
  network_address_local: false,
};
const START = /^firstRunCreateTitle/,
  RESTORE = /^firstRunRestoreTitle/;
let page: ReturnType<typeof mount>;
async function open(props: Partial<Parameters<typeof FirstRun>[0]> = {}) {
  page = mount(<FirstRun onComplete={() => {}} {...props} />);
  await page.settle();
}
async function wait(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await page.settle();
}
const answers = (known: Record<string, unknown>) =>
  mockApi.api.mockImplementation(async (path: string) => known[path] ?? {});
const heading = () => page.all(h => h.type === 'h1').map(textOf)[0];

describe('first run', () => {
  beforeEach(() => {
    mockApi.desktop = true;
    vi.clearAllMocks();
    vi.useFakeTimers();
  });
  afterEach(() => {
    page.unmount();
    vi.useRealTimers();
  });

  it('starts fresh: password, then the first folder and its scan, then the collection', async () => {
    const onComplete = vi.fn();
    answers({ '/setup/restore/candidates': sampleCandidates, '/roots': { id: 'r1' } });
    await open({ onComplete });
    expect(page.buttons(RESTORE)).toHaveLength(1);
    await page.press(START);
    await page.type('ownerPassword', 'strong-owner-password');
    await page.type('confirmOwnerPassword', 'strong-owner-passwore');
    expect(page.button('continue').props.disabled).toBe(true);
    await page.type('confirmOwnerPassword', 'strong-owner-password');
    await page.press('continue');
    expect(mockApi.api).toHaveBeenCalledWith('/access/setup', { password: 'strong-owner-password' });
    expect(onComplete).not.toHaveBeenCalled();
    expect(heading()).toBe('firstRunSourceTitle');
    await page.type('sourcePath', ' /volume1/Galgame/ ');
    await page.press('firstRunSourceAdd');
    expect(mockApi.api).toHaveBeenCalledWith('/roots', { path: '/volume1/Galgame/', label: 'Galgame' });
    expect(mockApi.api).toHaveBeenCalledWith('/scans', { root_id: 'r1', scope: '', exclude: [] });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
  it('lets the desktop skip the password and add the folder later, but not a browser', async () => {
    const onComplete = vi.fn();
    await open({ initialCandidates: { candidates: [], searched: [] }, onComplete });
    await page.press(START);
    expect(page.buttons('firstRunSkipOwner')).toHaveLength(0);
    page.unmount();
    await open({ initialCandidates: { candidates: [], searched: [] }, onComplete, passwordOptional: true });
    await page.press(START);
    await page.press('firstRunSkipOwner');
    await page.press('firstRunSourceLater');
    expect(mockApi.api).not.toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
  it('adds the folder only once when its scan cannot start', async () => {
    const onComplete = vi.fn();
    mockApi.api.mockImplementation(async (path: string) => {
      if (path === '/scans') throw new Error('Another scan is running');
      return { id: 'r1' };
    });
    await open({ initialCandidates: { candidates: [], searched: [] }, onComplete, passwordOptional: true });
    await page.press(START);
    await page.press('firstRunSkipOwner');
    await page.type('sourcePath', '/games');
    await page.press('firstRunSourceAdd');
    expect(page.role('alert').map(textOf)).toEqual(['Another scan is running']);
    expect(onComplete).not.toHaveBeenCalled();
    await page.press('firstRunEnter');
    expect(mockApi.api.mock.calls.filter(([path]) => path === '/roots')).toHaveLength(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
  it('asks only for the password when Core already has a collection', async () => {
    const onComplete = vi.fn();
    mockApi.api.mockRejectedValueOnce(
      new mockApi.ApiRequestError('Core is not fresh', 409, 'core_not_fresh'),
    );
    await open({ onComplete });
    expect(page.text()).toContain('firstRunNotFreshNote');
    expect(page.buttons(RESTORE)).toHaveLength(0);
    expect(page.buttons('back')).toHaveLength(0);
    mockApi.api.mockResolvedValue({});
    await page.type('ownerPassword', 'strong-owner-password');
    await page.type('confirmOwnerPassword', 'strong-owner-password');
    await page.press('continue');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
  it('restores a full backup only after the original Core is confirmed off, then waits for the restart', async () => {
    mockApi.desktop = false;
    const onReconnect = vi.fn();
    answers({
      '/setup/restore/inspect': fullInspect,
      '/setup/restore': {
        status: 'relaunching',
        mode: 'full',
        collection: '/data/collections/c1',
        relaunch: true,
        lan_disabled: true,
        warning: 'Update LAN address in settings.',
        replaced_identity: '/data/replaced-1',
        requires_new_session: true,
      },
    });
    mockApi.coreHealth.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await open({ initialCandidates: sampleCandidates, onReconnect, pollIntervalMs: 500 });
    await page.press(RESTORE);
    await page.press(/^Main Archive/);
    expect(mockApi.api).toHaveBeenCalledWith('/setup/restore/inspect', {
      path: '/backups/Galroon-backup-2026',
    });
    const preview = () =>
      textOf(page.role('region').find(h => h.props['aria-label'] === 'firstRunInspectTitle'));
    for (const text of [
      '"works":42',
      '"resources":50',
      'Schema 52',
      'sha256:SPKI-FULL',
      'firstRunNetworkNotLocal',
    ])
      expect(preview()).toContain(text);
    expect(page.button('firstRunStartRestore').props.disabled).toBe(true);
    await page.toggle('firstRunOriginalOfflineConfirm', true);
    await page.press('firstRunStartRestore');
    expect(mockApi.api).toHaveBeenCalledWith('/setup/restore', {
      path: '/backups/Galroon-backup-2026',
      sha256: 'deadbeef',
      original_offline: true,
    });
    expect(heading()).toBe('firstRunRestartingTitle');
    expect(page.text()).toContain('Update LAN address in settings.');
    await wait(500);
    expect(mockApi.coreHealth).toHaveBeenCalledTimes(1);
    expect(heading()).toBe('firstRunRestartingTitle');
    await wait(500);
    expect(mockApi.coreHealth).toHaveBeenCalledTimes(2);
    expect(heading()).toBe('firstRunRestartedTitle');
    expect(page.text()).toContain('firstRunReconnectFull');
    await page.press('firstRunReload');
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });
  it('restores a portable backup from a typed folder without that confirmation', async () => {
    mockApi.desktop = false;
    answers({
      '/setup/restore/inspect': {
        ...fullInspect,
        path: '/custom/portable-backup',
        mode: 'portable',
        origin: 'manual',
        sha256: 'cafebabe',
        spki_fingerprint: null,
        device_id: null,
        requires_original_offline: false,
        network_address: null,
        network_address_local: null,
      },
      '/setup/restore': { mode: 'portable', lan_disabled: false, warning: null },
    });
    mockApi.coreHealth.mockResolvedValue(true);
    await open({ initialCandidates: { candidates: [], searched: ['/backups'] }, pollIntervalMs: 200 });
    await page.press(RESTORE);
    await page.type('firstRunBackupPath', ' /custom/portable-backup ');
    await page.press('inspectBackup');
    expect(mockApi.api).toHaveBeenCalledWith('/setup/restore/inspect', { path: '/custom/portable-backup' });
    expect(page.all(h => h.props.type === 'checkbox')).toHaveLength(0);
    await page.press('firstRunStartRestore');
    expect(mockApi.api).toHaveBeenCalledWith('/setup/restore', {
      path: '/custom/portable-backup',
      sha256: 'cafebabe',
      original_offline: false,
    });
    await wait(200);
    await wait(200);
    expect(heading()).toBe('firstRunRestartedTitle');
    expect(page.text()).toContain('firstRunReconnectPortable');
  });
  // The desktop starts and stops its Core itself; that Core cannot restart into another collection on its own.
  it('restores through the desktop, which takes the catalog of a full backup without its identity', async () => {
    const onComplete = vi.fn();
    answers({ '/setup/restore/inspect': fullInspect });
    mockApi.folder.mockResolvedValue('/backups/Galroon-backup-2026');
    await open({ initialCandidates: { searched: [], candidates: [] }, onComplete });
    await page.press(RESTORE);
    await page.press('chooseFolder');
    expect(page.text()).not.toContain('firstRunOriginalOfflineConfirm');
    await page.press('firstRunStartRestore');
    expect(mockApi.restoreCore).toHaveBeenCalledWith('/backups/Galroon-backup-2026', 'deadbeef');
    expect(mockApi.api).not.toHaveBeenCalledWith('/setup/restore', expect.anything());
    expect(onComplete).toHaveBeenCalled();
  });
  it('stops waiting after a while and can check again', async () => {
    mockApi.desktop = false;
    answers({
      '/setup/restore/inspect': { ...fullInspect, mode: 'portable', requires_original_offline: false },
      '/setup/restore': { mode: 'portable' },
    });
    mockApi.coreHealth.mockResolvedValue(false);
    await open({ initialCandidates: sampleCandidates, pollIntervalMs: 10, maxPollAttempts: 2 });
    await page.press(RESTORE);
    await page.press(/^Main Archive/);
    await page.press('firstRunStartRestore');
    await wait(10);
    await wait(10);
    expect(page.role('alert').map(textOf)).toEqual(['firstRunRestartTimeout']);
    mockApi.coreHealth.mockResolvedValue(true);
    await page.press('firstRunCheckHealth');
    await wait(10);
    await wait(10);
    expect(heading()).toBe('firstRunRestartedTitle');
  });
});
