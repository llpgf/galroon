// States of Settings and of the entrance that the demo Core is not in by itself: connected accounts, paired
// devices, a Core that is away, a first run. Answers are fulfilled in the page, so other screens are unaffected.
import type { Page } from '@playwright/test';
import { works } from './demo/catalog.ts';
import type { DemoCore } from './demo/core.ts';

type Go = (page: Page, core: DemoCore) => Promise<void>;
const HOUR = 3600,
  now = () => Math.floor(Date.now() / 1000);

/** Answers `path` (below /api) with fixed data. */
export const answer = (page: Page, path: string, json: unknown | ((path: string) => unknown), status = 200) =>
  page.route(new RegExp(`/api${path}(\\?.*)?$`), route =>
    route.fulfill({
      status,
      json:
        typeof json === 'function'
          ? (json as (p: string) => unknown)(new URL(route.request().url()).pathname)
          : json,
    }),
  );
/** Gives the desktop shell's own commands answers, from the next load on. */
export const desktop = (page: Page, answers: Record<string, unknown>) =>
  page.addInitScript(known => {
    const shell = (window as any).__TAURI_INTERNALS__;
    const before = shell.invoke;
    shell.invoke = async (command: string, args: unknown) =>
      command in known ? structuredClone(known[command]) : before(command, args);
  }, answers);

const row = (
  n: number,
  kind: string,
  field: string,
  local: number | null,
  remote: number | null,
  more = {},
) => ({
  subject_id: 900001 + n,
  field,
  title: works[n].title,
  work_id: `w${n}`,
  local,
  remote,
  base: null,
  remote_rating: null,
  kind,
  candidates: [],
  fingerprint: `${n}${field}`,
  ...more,
});
const account = {
  user: { id: 'u12345', username: 'hoshizora' },
  mode: 'full',
  automatic: true,
  initialized: true,
  last_sync: now() - 3 * HOUR,
  error: '',
};
export const VNDB = {
  account,
  running: false,
  preview: 'p1',
  rows: [
    row(0, 'conflict', 'rating', 85, 90),
    row(4, 'conflict', 'status', 2, 1),
    row(9, 'match', 'entry', null, 2, {
      work_id: null,
      remote_rating: 78,
      candidates: [{ id: 'w9', title: works[9].title }],
    }),
    row(2, 'pull', 'status', 5, 1),
    row(12, 'import', 'entry', null, 2, { work_id: null, remote_rating: 87 }),
    row(6, 'push', 'status', 2, 5),
    row(7, 'push', 'rating', 80, null),
    row(8, 'same', 'status', 2, 2),
  ],
};
const someone = (id: string, kind: string, name: string, original: string) => ({ id, kind, name, original });
const change = (entity: ReturnType<typeof someone>, action: string, page: string, skipped = false) => ({
  entity,
  action,
  skipped,
  page: 'https://bgm.tv/' + page,
});
/** The first comparison of favourites, read and waiting for a yes. */
export const FAVOURITES = {
  connected: true,
  enabled: true,
  confirmed: false,
  fetched: now() - 120,
  comparing: 0,
  making: 0,
  held: 0,
  fingerprint: 'f1',
  changes: [
    change(someone('c2001', 'character', 'Hoshino Mio', '星野 澪'), 'add_there', 'character/7001'),
    change(someone('s903', 'person', 'Fujisaki Yuu', '藤崎 悠'), 'add_there', 'person/7002', true),
    change(someone('c2010', 'character', 'Kurosaki Rin', '黒崎 凛'), 'add_here', 'character/7003'),
    change(someone('p500', 'company', 'Lunaria', 'Lunaria'), 'add_here', 'person/7004'),
  ],
  alone: {
    here: [someone('c2044', 'character', 'Shirayuki', '白雪')],
    there: [
      { kind: 'character', name: '青い猫のロボット', page: 'https://bgm.tv/character/7005' },
      { kind: 'person', name: '架空太郎', page: 'https://bgm.tv/person/7006' },
    ],
  },
  error: '',
};
/** The same once agreed to: nothing left to do but what has no entry on the other side. */
export const SYNCED = { ...FAVOURITES, confirmed: true, changes: [] };
export const BANGUMI = {
  account: { ...account, user: { id: 9, username: 'hoshizora', nickname: '星空' } },
  running: false,
  preview: 'p1',
  rows: [],
};
const favourites =
  (state: object, then?: (page: Page) => Promise<unknown>): Go =>
  async (page, core) => {
    await answer(page, '/bangumi(/preview)?', BANGUMI);
    await answer(page, '/bangumi/favourites', { ...FAVOURITES, ...state });
    await section('sync', async page => {
      await page.locator('#setting-favourite-sync').scrollIntoViewIfNeeded();
      await then?.(page);
    })(page, core);
  };
const ACCESS = {
  '/access/status': { configured: true },
  '/access/devices': [
    ['desktop', '書房的桌機', 'bypass', 2],
    ['desktop', 'Claude', 'suggest', 26],
    ['web_owner', '客廳的平板', null, 5],
    ['web', '朋友的筆電', null, 500],
  ].map(([role, name, permission, hours], i) => ({
    id: `d${i}`,
    name,
    role,
    permission,
    assistant: name === 'Claude',
    created: now() - 900 * HOUR,
    expires: role === 'web' ? now() - 400 * HOUR : null,
    last_used: now() - Number(hours) * HOUR,
    revoked: false,
  })),
  '/access/pairing-codes': [{ id: 'c1', name: '臥室的筆電', role: 'desktop', expires: now() + 240 }],
  '/access/assistants': {
    configured: true,
    codes: [
      { id: 'c2', name: 'Codex', expires: now() + 240, permission: 'suggest', scopes: ['suggest', 'plans'] },
    ],
    assistants: [
      ['Claude', 'custom', ['suggest', 'plans', 'progress', 'tags', 'ratings'], 2],
      ['書房的助手', 'read', [], 26],
    ].map(([name, permission, scopes, hours], i) => ({
      id: `a${i}`,
      name,
      permission,
      scopes,
      created: now() - 900 * HOUR,
      last_used: now() - Number(hours) * HOUR,
    })),
  },
  '/access/assistants/pairing': {
    name: 'Claude',
    code: 'AB12-CD34-EF56',
    expires: now() + 290,
    permission: 'suggest',
    scopes: ['suggest', 'plans'],
    pairing_string: `galroon-pair:v1?addr=192.168.1.20:14830&code=AB12CD34EF56&fp=${'k7qx2m'.repeat(9).slice(0, 52)}`,
  },
  '/access/network': {
    status: 'configured',
    settings: { version: 1, enabled: true, address: '192.168.1.20', port: 14830, hostnames: ['nas.local'] },
    certificate_sha256:
      '5f:1e:0a:9c:44:d1:7b:e8:3a:26:90:cd:11:fe:72:08:b5:6d:43:aa:19:e7:0c:58:92:3b:f4:61:d8:07:ce:35',
    spki_fingerprint: 'sha256:Zm9yIGRlbW8gcHVycG9zZXMgb25seSwgbm90IGEga2V5',
  },
};
const backup = (id: string, hours: number, origin: string, mode: string, more = {}) => ({
  id,
  path: `/volume1/backups/galroon/Galroon-backup-2026-12-${id}`,
  created: now() - hours * HOUR,
  origin,
  mode,
  manifest: {
    created: now() - hours * HOUR,
    bytes: 48_300_000,
    sha256: 'demo',
    version: 4,
    schema: 57,
    library: { id: '3f0c2f3e-demo', name: 'My collection' },
    artwork: { images: 1240, profiles: 311, bytes: 912_000_000 },
  },
  ...more,
});
const SCHEDULE = {
  version: 1,
  enabled: true,
  destination: '/volume1/backups/galroon',
  frequency: 'weekly',
  minute_utc: 1230,
  weekday: 0,
  keep: 14,
  mode: 'full',
  artwork: true,
  last_started: now() - 40 * HOUR,
  last_success: now() - 40 * HOUR,
  last_error: null,
  last_path: null,
  running: false,
  next_run: now() + 128 * HOUR,
  available_bytes: 2_400_000_000_000,
};
const CORES = {
  selected: null,
  entries: [
    { id: 'n1', name: 'Living-room NAS', url: 'https://192.168.1.20:14830', library_id: 'a', device_id: 'b' },
  ],
};
const UPDATE = {
  current: '0.6.0',
  install_kind: 'desktop',
  can_self_update: true,
  enabled: true,
  interval_days: 7,
  checking: false,
  last_checked: now() - 6 * HOUR,
  last_error: null,
  update_available: true,
  latest: {
    version: '0.7.0',
    name: 'Galroon 0.7.0',
    url: 'https://github.com/llpgf/galroon/releases',
    notes: '- 整理頁可以一次歸檔整個月份\n- 收藏頁載入更快',
    published_at: null,
  },
};

async function dress(page: Page) {
  await desktop(page, {
    list_connections: CORES,
    restore_history: [
      { path: '/volume1/snapshots/1', created: now() - 700 * HOUR, library: { name: 'My collection' } },
    ],
    diagnostic_logs: {
      available: true,
      error: null,
      text: '2026-12-22T04:30:11Z WARN source offline: NAS Galgame',
    },
  });
  await answer(page, '/vndb_sync(/preview)?', VNDB);
  for (const [path, data] of Object.entries(ACCESS)) await answer(page, path, data);
  await answer(page, '/backups', [
    backup('21-0430', 40, 'scheduled', 'full'),
    backup('17-2210', 130, 'manual', 'portable'),
    backup('14-0430', 208, 'scheduled', 'full'),
    backup('07-0430', 376, 'scheduled', 'full', { deleted: true }),
  ]);
  await answer(page, '/backups/schedule', SCHEDULE);
  await answer(page, '/backups/inspect', backup('17-2210', 130, 'manual', 'portable').manifest);
  await answer(page, '/translation/settings', {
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
    untranslated_works: 12,
    total_works: 39,
    untranslated_characters: 48,
    total_characters: 171,
  });
}
const section =
  (name: string, then?: (page: Page) => Promise<unknown>): Go =>
  async page => {
    await dress(page);
    await page.evaluate(hash => (location.hash = hash), `#/settings${name && '/' + name}`);
    await page.reload();
    await page.locator('.settings').waitFor();
    await page.waitForTimeout(700);
    await then?.(page);
    await page.waitForTimeout(400);
  };
const press = (selector: string) => (page: Page) => page.locator(selector).first().click();
/** Reloads into the entrance: Core fails with this message, or with none never answers. */
const entrance =
  (failure: string): Go =>
  async page => {
    await desktop(page, { list_connections: CORES });
    await page.addInitScript(message => {
      const shell = (window as any).__TAURI_INTERNALS__;
      const before = shell.invoke;
      shell.invoke = async (command: string, args: unknown) => {
        if (command === 'core_session') {
          if (message) throw message;
          return new Promise(() => {});
        }
        return before(command, args);
      };
    }, failure);
    await page.reload();
    await page.locator('.entry').waitFor();
    await page.waitForTimeout(900);
  };
const signIn: Go = async page => {
  await page.addInitScript(() => {
    (window as any).isTauri = false;
  });
  await answer(page, '/access/me', { error: 'Sign in' }, 401);
  await page.reload();
  await page.locator('.entry').waitFor();
};
const BACKUPS_FOUND = {
  searched: ['/volume1/backups'],
  candidates: [
    ['Galroon-backup-2026-12-21', 40, 'full', 'scheduled'],
    ['Galroon-backup-2026-12-17', 130, 'portable', 'manual'],
  ].map(([name, hours, mode, origin]) => ({
    path: `/volume1/backups/${name}`,
    name,
    created: now() - Number(hours) * HOUR,
    version: 4,
    mode,
    origin,
    bytes: 48_300_000,
    sha256: 'demo',
    schema: 57,
    has_artwork: true,
    artwork_bytes: 912_000_000,
    library: { id: 'demo', name: 'My collection', revision: 3 },
    spki_fingerprint: null,
    core_version: '0.6.0',
  })),
};
const MISSING = {
  sources: [
    { id: 'nas', label: 'NAS Galgame', missing: 14, remaining: 9120, hold: null },
    { id: 'old', label: '舊硬碟', missing: 318, remaining: 0, hold: 'offline' },
  ],
  root: 'nas',
  items: works.slice(0, 6).map((work, i) => ({
    id: `r${i}`,
    title: work.title,
    path: `2026-1${i % 3}/[2612${10 + i}][${work.studio}] ${work.title} DL版`,
    work: i === 4 ? null : work.title,
    missing: i + 1,
    files: i === 2 ? 3 : i + 4,
    bytes: 1.4e9 * (i + 1),
  })),
  total: 6,
};
const SKIPPED = {
  items: [
    { root: 'nas', path: '2026-12/#recycle', reason: 'system' },
    { root: 'nas', path: 'BGM/[Lossless] 夏空のパレット オリジナルサウンドトラック', reason: 'excluded' },
    { root: 'nas', path: 'galroon-backup-20261220', reason: 'backup' },
    { root: 'nas', path: '捷徑/舊硬碟', reason: 'link' },
    { root: 'nas', path: '2019/.DS_Store', reason: 'unknown' },
  ],
  total: 5,
  reasons: { backup: 1, excluded: 1, link: 1, system: 1, unknown: 1 },
};
const REMOVED = {
  items: works.slice(6, 9).map((work, i) => ({
    id: `gone${i}`,
    title: work.title,
    original_title: work.title,
    cover: '',
    removed: Math.floor(Date.now() / 1000) - (i * 9 + 1) * 86400,
  })),
};
export const PREFERRED = {
  works: 214,
  fields: { title: 214, description: 180 },
  samples: works.slice(0, 5).map((work, i) => ({
    id: `w${i}`,
    title: work.title,
    field: i % 2 ? 'description' : 'title',
    before: i % 2 ? work.description : work.title,
    after:
      i % 2 ? '高中最後一個夏天，天文社的四個人約好一起看流星雨。'.repeat(3) : `${work.title}（中文名稱）`,
  })),
};
const care =
  (then?: (page: Page) => Promise<unknown>): Go =>
  async page => {
    await answer(page, '/files/missing', MISSING);
    await answer(page, '/files/skipped', SKIPPED);
    await answer(page, '/works/removed', REMOVED);
    await answer(page, '/metadata/defaults/preview', PREFERRED);
    await section('care', then)(page, undefined as never);
  };
const firstRun =
  (then?: (page: Page) => Promise<unknown>): Go =>
  async page => {
    await answer(page, '/access/status', { configured: false });
    await answer(page, '/setup/restore/candidates', BACKUPS_FOUND);
    await answer(page, '/setup/restore/inspect', {
      path: BACKUPS_FOUND.candidates[0].path,
      manifest: {},
      mode: 'full',
      origin: 'scheduled',
      sha256: 'demo',
      schema: 57,
      works: 412,
      resources: 803,
      files: 9120,
      roots: 2,
      spki_fingerprint: 'sha256:Zm9yIGRlbW8gcHVycG9zZXMgb25seSwgbm90IGEga2V5',
      device_id: 'demo',
      requires_original_offline: true,
      network_address: '192.168.1.20',
      network_address_local: false,
    });
    await page.reload();
    await page.locator('.entry-options').waitFor();
    await then?.(page);
    await page.waitForTimeout(300);
  };

export const SETTINGS_ROUTES: [string, Go, boolean?][] = [
  ['settings', section(''), true],
  ['settings-search', section('', page => page.locator('.settings-search input').fill('備份'))],
  ['settings-collection', section('collection'), true],
  ['settings-sync', section('sync'), true],
  ['settings-sync-review', section('sync', press('.set-attention .btn'))],
  ['settings-sync-connect', section('sync', press('.sync-account:nth-of-type(2) .set-control .btn'))],
  ['settings-favourites', favourites({}), true],
  ['settings-favourites-off', favourites({ enabled: false })],
  ['settings-favourites-comparing', favourites({ comparing: 14, changes: [] })],
  [
    'settings-favourites-review',
    favourites(
      {},
      press('.set-row:has(#setting-favourite-sync) + .set-row .btn, #setting-favourite-sync + .set-row .btn'),
    ),
  ],
  ['settings-translation', section('translation'), true],
  ['settings-translation-service', section('translation', press('#setting-translation .btn'))],
  ['settings-devices', section('devices'), true],
  ['settings-pair', section('devices', press('.set-group:nth-of-type(2) > header .btn-s'))],
  [
    'settings-revoke',
    section('devices', async page => {
      await page.locator('.set-row .popover-anchor > button').nth(1).click();
      await page.locator('.menu-item').click();
    }),
  ],
  ['settings-assistants', section('assistants'), true],
  [
    'settings-assistant-rights',
    section('assistants', press('.set-row:nth-of-type(2) .set-control > .btn')),
    true,
  ],
  [
    'settings-assistant-code',
    section('assistants', async page => {
      await page.locator('.set-group > header .btn-s').first().click();
      await page.getByRole('dialog').locator('input').first().fill('Claude');
      await page.locator('button[form="assistant"]').click();
    }),
  ],
  ['settings-care', care(press('#setting-skipped .btn')), true],
  [
    'settings-care-clearing',
    care(async page => {
      await page.locator('.care-list input').nth(1).check();
      await page.locator('.care-list input').nth(2).check();
      await page.locator('#setting-missing .set-control .btn').click();
    }),
    true,
  ],
  [
    'settings-care-sources',
    care(async page => {
      await page.locator('#setting-metadata-defaults select').selectOption('bangumi');
      await page.locator('.care-changes').waitFor();
    }),
    true,
  ],
  ['settings-shortcuts', section('shortcuts'), true],
  ['settings-core', section('core'), true],
  ['settings-backup', section('backup'), true],
  [
    'settings-schedule',
    section('backup', press('.set-group:nth-of-type(1) .set-row:nth-child(2) .set-control .btn')),
  ],
  ['settings-restore', section('backup', press('#setting-restore .btn'))],
  [
    'settings-restore-preview',
    section('backup', async page => {
      await press('#setting-restore .btn')(page);
      await page.locator('.set-pick > button').nth(1).click();
    }),
  ],
  [
    'settings-about',
    async page => {
      await answer(page, '/updates', UPDATE);
      await section('about')(page, undefined as never);
    },
    true,
  ],
  [
    'update-banner',
    async page => {
      await answer(page, '/updates', UPDATE);
      await section('')(page, undefined as never);
      await page.locator('.update-banner summary').click();
    },
  ],
  ['entry-connecting', entrance('')],
  ['entry-offline', entrance('Connection refused (os error 111)')],
  ['entry-repair', entrance('credential_invalid')],
  ['entry-signin', signIn],
  [
    'entry-signin-password',
    async (page, core) => {
      await signIn(page, core);
      await page.getByRole('radio').nth(1).click();
    },
  ],
  ['entry-firstrun', firstRun()],
  [
    'entry-firstrun-source',
    firstRun(async page => {
      await page.locator('.entry-options > button').first().click();
      await page.locator('.entry-actions .btn-quiet').click();
    }),
  ],
  ['entry-firstrun-restore', firstRun(page => page.locator('.entry-options > button').nth(1).click())],
  [
    'entry-firstrun-inspect',
    firstRun(async page => {
      await page.locator('.entry-options > button').nth(1).click();
      await page.locator('.entry-options > button').first().click();
    }),
  ],
  [
    'offline-banner',
    async page => {
      await page.evaluate(() => {
        (window as any).__TAURI_INTERNALS__.invoke = async () => {
          throw 'Connection refused (os error 111)';
        };
      });
      await page.route('**/api/**', route => route.abort('connectionrefused'));
      await page.locator('.connection-banner .btn-primary').waitFor({ timeout: 40_000 });
      await page.waitForTimeout(600);
    },
  ],
];
