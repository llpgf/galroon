import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../core/api', () => ({
  api: vi.fn(),
  bytes: (n: number) => `${n} B`,
  connect: vi.fn(),
  coreHealth: vi.fn(),
  isDesktop: false,
}));
import i18n from 'i18next';
import type { CollectionContext } from '../core/api';
import { APP_VERSION } from '../core/version';
import { UpdateBanner } from './UpdateBanner';
import { AboutPanel } from '../features/settings/AboutPanel';
import { SettingsLayout } from '../features/settings/SettingsLayout';
import type { UpdateState } from './updates';
import type { useUpdates } from './useUpdates';
const state: UpdateState = {
  current: APP_VERSION,
  install_kind: 'docker',
  can_self_update: false,
  enabled: true,
  checking: false,
  last_checked: null,
  last_error: null,
  update_available: true,
  latest: {
    version: '9.0.0',
    name: 'New release',
    url: 'https://github.com/llpgf/galroon/releases/tag/v9.0.0',
    notes: '<img src=x onerror=alert(1)>\nPlain text',
    published_at: null,
  },
};
const makeUpdates = (
  overrides: Partial<ReturnType<typeof useUpdates>> = {},
): ReturnType<typeof useUpdates> => ({
  state,
  error: '',
  busy: false,
  applying: false,
  progress: { phase: 'idle' },
  canApply: false,
  canUpdateCore: false,
  canUpdateDesktop: false,
  needsForceConfirm: false,
  check: vi.fn(),
  setEnabled: vi.fn(),
  setIntervalDays: vi.fn(),
  apply: vi.fn(),
  ...overrides,
});
beforeEach(async () => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('navigator', { language: 'en' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
  await import('../i18n/i18n');
  await i18n.changeLanguage('en');
});
afterEach(() => vi.unstubAllGlobals());
describe('release notice UI', () => {
  it('escapes release notes, links normally and explains Docker updates', async () => {
    await i18n.changeLanguage('en');
    const html = renderToStaticMarkup(<UpdateBanner updates={makeUpdates()} coreVersion={APP_VERSION} />);
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('<img');
    expect(html).toContain('container image');
    expect(html).toContain('target="_blank" rel="noreferrer"');
    expect(html).toContain('<details>');
    expect(html).toContain('Skip this version');
  });
  it('shows version mismatch without GitHub and even when the release was skipped', () => {
    vi.stubGlobal('localStorage', { getItem: () => state.latest!.version });
    for (const update of [null, state]) {
      const html = renderToStaticMarkup(
        <UpdateBanner updates={makeUpdates({ state: update })} coreVersion="1.2.3" />,
      );
      expect(html).toContain('different versions; update both');
      expect(html).not.toContain('Release page');
    }
    expect(
      renderToStaticMarkup(<UpdateBanner updates={makeUpdates({ state: null })} coreVersion={APP_VERSION} />),
    ).toBe('');
  });
  const core = (version: string): CollectionContext['core'] => ({
    device: { id: 'device', name: 'Living room NAS', platform: 'linux' },
    instance_id: 'instance',
    version,
    location: 'local',
    transport: 'lan',
  });
  it('gives the app and Core a card each, with their own version, state and release', async () => {
    await i18n.changeLanguage('en');
    const about = (version: string, latest: string | null) =>
      renderToStaticMarkup(
        <AboutPanel
          updates={makeUpdates({
            state: {
              ...state,
              last_checked: 1,
              last_error: null,
              update_available: !!latest,
              latest: latest ? { ...state.latest!, version: latest } : null,
            },
          })}
          core={core(version)}
          canWrite
        />,
      );
    const same = about(APP_VERSION, null);
    expect(same).toContain('Core on Living room NAS');
    expect(same.match(/Up to date/g)).toHaveLength(2);
    expect(same).toContain(`/releases/tag/v${APP_VERSION}"`);
    // Only the half that is behind is told so, and it wins over a newer release.
    const older = about('0.0.1', null);
    expect(older).toContain('/releases/tag/v0.0.1"');
    expect(older.match(/Older than the other part/g)).toHaveLength(1);
    expect(older).toContain(`Older than the other part (${APP_VERSION})`);
    expect(about(APP_VERSION, '99.0.0').match(/99\.0\.0 is available/g)!.length).toBeGreaterThanOrEqual(2);
  });
  it('offers update controls only to writable roles and always includes About', () => {
    const updates = makeUpdates();
    const web = renderToStaticMarkup(
      <AboutPanel updates={updates} core={core(APP_VERSION)} canWrite={false} />,
    );
    expect(web).toContain('This page');
    expect(web).toContain('Release page');
    expect(web).not.toContain('role="switch"');
    expect(web).not.toContain('Check now');
    const owner = renderToStaticMarkup(<AboutPanel updates={updates} canWrite />);
    expect(owner).toContain('role="switch"');
    expect(owner).toContain('Check now');
    expect(
      renderToStaticMarkup(
        <SettingsLayout
          sections={[
            { id: 'appearance', entries: [], content: <p>Look</p> },
            { id: 'about', entries: [], content: <p>About this app</p> },
          ]}
          section="about"
          onOpen={() => {}}
        />,
      ),
    ).toMatch(/href="#\/settings\/about" aria-current="page".*About this app/);
  });
  it('renders coordinated Core & Desktop update button, progress bar and force-pause option', async () => {
    await i18n.changeLanguage('en');
    const updates = makeUpdates({
      state: { ...state, can_self_update: true },
      canApply: true,
      canUpdateCore: true,
      canUpdateDesktop: true,
      applying: true,
      progress: { phase: 'core_downloading', targetVersion: '9.0.0', downloaded: 512, total: 1024 },
    });
    const html = renderToStaticMarkup(<UpdateBanner updates={updates} coreVersion={APP_VERSION} canWrite />);
    expect(html).toContain('Updating…');
    expect(html).toContain('Step 1/2');
    expect(html).toContain('Downloading Core 9.0.0');
    expect(html).toContain('512 B / 1024 B (50%)');
    expect(html).toContain('<progress');
    const blocked = makeUpdates({
      state: { ...state, can_self_update: true },
      canApply: true,
      canUpdateCore: true,
      error: 'Active background tasks are running.',
      needsForceConfirm: true,
    });
    const blockedHtml = renderToStaticMarkup(
      <AboutPanel updates={blocked} core={core(APP_VERSION)} canWrite />,
    );
    expect(blockedHtml).toContain('Pause tasks and update');
    expect(blockedHtml).toContain('notice-warn');
    expect(blockedHtml).toContain('Tasks are still running');
  });
  it('includes Traditional Chinese update strings', async () => {
    await i18n.changeLanguage('zh-TW');
    expect(renderToStaticMarkup(<UpdateBanner updates={makeUpdates()} />)).toContain('發行頁面');
    const both = makeUpdates({
      state: { ...state, can_self_update: true },
      canApply: true,
      canUpdateCore: true,
      canUpdateDesktop: true,
    });
    expect(
      renderToStaticMarkup(<UpdateBanner updates={both} coreVersion={APP_VERSION} canWrite />),
    ).toContain('同時更新 Core 與桌面版');
    await i18n.changeLanguage('en');
  });
});
