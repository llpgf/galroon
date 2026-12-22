// Activity and Sources in the states the demo collection never gets into by itself. Those are answered by the
// page's own routes, so the Core that every other screen shares stays as it is.
import type { Page } from '@playwright/test';
import type { Job, Root } from '../../src/core/api.ts';
import type { Screen } from './screens.ts';

const at =
  (hash: string, wait = 900) =>
  async (page: Page) => {
    await page.evaluate(h => {
      location.hash = h;
    }, hash);
    await page.waitForTimeout(wait);
  };
const MINUTE = 60,
  HOUR = 3600,
  DAY = 86400;
const now = Math.floor(Date.now() / 1000);
const empty = {
  version: 1 as const,
  new_works: 0,
  new_editions: 0,
  new_resources: 0,
  new_files: 0,
  updated_files: 0,
  unmatched_resources: 0,
  needs_review: 0,
  skipped: 0,
  failed: 0,
};
const root = (id: string, label: string, path: string, change: Partial<Root> = {}): Root => ({
  id,
  label,
  path,
  role: 'source',
  online: true,
  missing: 0,
  unverified: 0,
  ...change,
});
const ROOTS = [
  root('nas', 'NAS Galgame', '\\\\?\\UNC\\diskstation\\media\\Galgame'),
  root('old', '舊硬碟', 'E:\\Backup\\2019 以前的遊戲\\Galgame', { online: false }),
  root('doujin', '同人作品', 'D:\\Doujin', { missing: 3 }),
];
const job = (id: string, ago: number, change: Partial<Job>): Job => ({
  id,
  kind: 'scan',
  state: 'completed',
  processed: 0,
  discovered: 0,
  bytes: 0,
  errors: 0,
  message: '',
  created: now - ago,
  automatic: true,
  root_id: 'nas',
  source: 'NAS Galgame',
  scope: '',
  summary: empty,
  ...change,
});
const JOBS: Job[] = [
  job('0d4b7e1a-running-scan', 40, {
    state: 'running',
    processed: 18_432,
    discovered: 18_432,
    bytes: 3.1e12,
    current_path:
      '\\\\diskstation\\media\\Galgame\\2026-12\\[261225][Koharu Works] 聖夜のクラウンメイデン DL版\\data\\voice',
    summary: { ...empty, new_resources: 6, new_files: 214 },
  }),
  job('copy', 3 * MINUTE, {
    kind: 'acquire',
    state: 'running',
    source: null,
    root_id: null,
    summary: null,
    automatic: false,
    resource: '夏空のアステリズム (2026-12)',
    processed: 1,
    discovered: 3,
    bytes: 2.4e9,
    current_path: '\\\\diskstation\\media\\Galgame\\[Lumière Soft] 夏空のアステリズム (2026-12)\\disc1.iso',
  }),
  job('match', 20 * MINUTE, {
    kind: 'match',
    state: 'paused',
    source: null,
    root_id: null,
    processed: 41,
    discovered: 120,
    errors: 1,
    message: 'VNDB could not be reached within 8 seconds. Try again later.',
  }),
  job('part', 2 * HOUR, {
    scope: '2026-12',
    processed: 640,
    summary: { ...empty, new_resources: 12, new_files: 385, updated_files: 2 },
  }),
  ...[3, 4, 5, 6].map(h => job('quiet' + h, h * HOUR, { processed: 18_218 })),
  job('m2', DAY, {
    kind: 'match',
    source: null,
    root_id: null,
    processed: 14,
    discovered: 14,
    summary: { ...empty, new_works: 9, needs_review: 2 },
  }),
  job('hash', DAY + HOUR, {
    kind: 'hash',
    source: null,
    root_id: null,
    summary: null,
    state: 'cancelled',
    processed: 212,
    discovered: 1980,
    bytes: 8.1e11,
  }),
  job('broken', DAY + 2 * HOUR, {
    root_id: 'doujin',
    source: '同人作品',
    processed: 2210,
    errors: 2,
    message: 'Scan completed with errors. Some folders could not be read.',
    summary: { ...empty, new_files: 8, failed: 2 },
  }),
];
const issue = (id: number, category: string, kind: string, change = {}) => ({
  id,
  category,
  kind,
  resource_id: category === 'source' ? null : 'r' + id,
  root_id: 'nas',
  source: 'NAS Galgame',
  state: 'open',
  revision: 1,
  reason: '',
  title: '',
  path: '',
  retry_pending: false,
  suggestion: null,
  ...change,
});
const doujin = { root_id: 'doujin', source: '同人作品' };
const PROBLEMS = [
  issue(20, 'acquire', 'acquire_failed', {
    title: 'ノクターン・レゾナンス',
    reason: 'Not enough free space in the destination folder.',
  }),
  issue(19, 'source', 'scan_partial', {
    ...doujin,
    title: '同人作品',
    reason: 'Scan completed: Scan completed with errors. Some folders could not be read.',
  }),
  issue(18, 'availability', 'missing', { ...doujin, title: '路地裏ねこ喫茶', path: '路地裏ねこ喫茶.zip' }),
  issue(17, 'availability', 'missing', { ...doujin, title: 'RJ990412', path: '2024/RJ990412' }),
];
const UNMATCHED = [
  issue(16, 'matching', 'query_failed', { title: '冬物語セット', path: '冬物語セット' }),
  ...['RJ990777', '1368659', '聖夜のクラウンメイデン 予約特典ドラマCD'].map((title, i) =>
    issue(15 - i, 'matching', 'unmatched', {
      title,
      path: '2026-12/' + title,
      reason: 'No VNDB candidate found.',
    }),
  ),
];
const watch = {
  enabled: true,
  exclude: [] as string[],
  revision: 1,
  status: 'watching',
  message: '',
  needs_scan: false,
  pending: 0,
  job_id: null,
  job_state: null,
};
const MATCHING = {
  waiting: true,
  job: { id: 'match', matched: 28 },
  watch: { total: 3, watching: 2, unavailable: 1 },
  updates: [{ job_id: 'm2', kind: 'match.completed', data: { matched: 12, review: 2 } }],
};
/** Answers the reads of both pages; everything else still goes to the demo Core. */
async function pretend(page: Page, answers: Record<string, unknown>) {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api', '');
    const answer = answers[path + url.search] ?? answers[path];
    return answer === undefined
      ? route.fallback()
      : route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer) });
  });
  await page.reload();
  await page.getByRole('navigation').first().waitFor();
}
const page_ = (items: unknown[]) => ({ items, next: null });
const BUSY = {
  '/roots': ROOTS,
  '/jobs': page_(JOBS),
  '/matching': MATCHING,
  '/issues?state=open&category=other': page_(PROBLEMS),
  '/issues?state=open&category=matching': page_(UNMATCHED),
  '/timeline': page_([]),
  '/roots/nas/watch': { ...watch, exclude: ['Backups', 'BGM'], pending: 0 },
  '/roots/old/watch': { ...watch, status: 'offline', needs_scan: true },
  '/roots/doujin/watch': { ...watch, enabled: false, status: 'disabled', needs_scan: true },
  '/resources/page?root_id=nas&status=all': { ...page_([]), total: 1243 },
  '/resources/page?root_id=nas&status=unmatched': { ...page_([]), total: 5 },
  '/resources/page?root_id=old&status=all': { ...page_([]), total: 318 },
  '/resources/page?root_id=old&status=unmatched': { ...page_([]), total: 0 },
  '/resources/page?root_id=doujin&status=all': { ...page_([]), total: 96 },
  '/resources/page?root_id=doujin&status=unmatched': { ...page_([]), total: 0 },
};
const NOTHING = {
  '/roots': [],
  '/jobs': page_([]),
  '/matching': { ...MATCHING, waiting: false, job: null, watch: { total: 0, watching: 0 }, updates: [] },
  '/issues': page_([]),
  '/timeline': page_([]),
};
const busy = (hash: string) => async (page: Page) => {
  await pretend(page, BUSY);
  await at(hash)(page);
};
const more = (page: Page) => page.locator('.source-actions .popover-anchor button').first();

const shot = (name: string, go: Screen['go'], change: Partial<Screen> = {}): Screen => ({
  name,
  theme: 'dark',
  language: 'zh-TW',
  width: 1600,
  height: 900,
  go,
  ...change,
});
const LIGHT = { theme: 'light' as const },
  PHONE = { width: 390, height: 844, full: true },
  ENGLISH = { language: 'en' as const, width: 1280, height: 800 };
export const ACTIVITY_SCREENS: Screen[] = [
  shot('tasks-busy-dark', busy('#/tasks'), { width: 1920, height: 860 }),
  shot('tasks-busy-light', busy('#/tasks'), LIGHT),
  shot('tasks-busy-en', busy('#/tasks'), ENGLISH),
  shot('tasks-busy-phone', busy('#/tasks'), PHONE),
  shot('tasks-open-dark', async page => {
    await at('#/tasks', 1500)(page);
    await page.locator('.cause-toggle').first().click();
    await page.locator('.past-main[aria-expanded]').first().click();
  }),
  shot('tasks-plans-dark', async page => {
    await at('#/tasks')(page);
    await page.locator('.activity-history .segmented button').nth(1).click();
  }),
  shot('tasks-log-dark', async page => {
    await at('#/tasks')(page);
    await page.locator('.activity-history .segmented button').nth(2).click();
    await page.waitForTimeout(500);
  }),
  shot('tasks-empty-dark', async page => {
    await pretend(page, NOTHING);
    await at('#/tasks')(page);
  }),
  shot('sources-light', at('#/sources'), LIGHT),
  shot('sources-busy-dark', busy('#/sources'), { width: 1920, height: 860 }),
  shot('sources-busy-en', busy('#/sources'), ENGLISH),
  shot('sources-busy-phone', busy('#/sources'), PHONE),
  shot('sources-empty-dark', async page => {
    await pretend(page, NOTHING);
    await at('#/sources')(page);
  }),
  shot('sources-menu-dark', async page => {
    await at('#/sources')(page);
    await more(page).click();
  }),
  shot('sources-add-dark', async page => {
    await at('#/sources')(page);
    await page.locator('.page-actions button').click();
  }),
  shot(
    'sources-add-typed-light',
    async page => {
      await at('#/sources')(page);
      await page.locator('.page-actions button').click();
      await page.locator('.source-pick .btn-link').click();
      await page.locator('.source-form input.mono').fill('D:\\Games\\同人作品');
      await page.locator('.source-form input[type=radio]').nth(1).check();
    },
    LIGHT,
  ),
  shot('sources-watch-dark', async page => {
    await at('#/sources')(page);
    await more(page).click();
    await page.locator('.source .menu-item').nth(1).click();
  }),
  shot('sources-remap-dark', async page => {
    await pretend(page, {
      ...BUSY,
      '/roots/old/remap/preview': {
        old_path: 'E:\\Backup',
        new_path: 'F:\\Galgame',
        files: 2140,
        found: 2131,
        missing: 7,
        changed: 2,
        jobs: 1,
        plans: 0,
        digest: 'demo',
      },
    });
    await at('#/sources')(page);
    await page.locator('.source .notice .btn').first().click();
    await page.locator('.remap input').fill('F:\\Galgame');
    await page.locator('.sheet footer .btn-primary').click();
  }),
];
