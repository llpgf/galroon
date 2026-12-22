// Sources and Activity, driven through the real page against a real Core.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Job, Root } from '../../src/core/api.ts';
import { ORIGIN, connect, setStage, type Stage } from './stage.ts';

const AT = '/tmp/galroon-ui/activity';
let stage: Stage, page: Page, errors: string[], nas: Root;
const settled = () =>
  expect
    .poll(
      async () => {
        const { items } = await stage.core.api<{ items: Job[] }>('/jobs?paged=true');
        const { waiting } = await stage.core.api('/matching');
        // Artwork downloads run beside everything else, and here they have nowhere to download from.
        return (
          waiting ||
          items.some(
            j => j.kind !== 'artwork' && ['queued', 'running', 'pausing', 'cancelling'].includes(j.state),
          )
        );
      },
      { timeout: 90_000 },
    )
    .toBe(false);
const quietly = async (id: string) => {
  const { revision } = await stage.core.api(`/roots/${id}/watch`);
  await stage.core.api(`/roots/${id}/watch`, { revision, enabled: false, exclude: [] });
};
function game(folder: string, name: string) {
  mkdirSync(join(folder, name), { recursive: true });
  writeFileSync(join(folder, name, 'data.zip'), 'demo');
  writeFileSync(join(folder, name, 'readme.txt'), 'demo');
}
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'activity');
  [nas] = await stage.core.api<Root[]>('/roots');
  // Only scans that a test asks for, so each knows what it will find.
  await quietly(nas.id);
  await stage.core.api('/matching/start', {});
  await settled();
});
test.afterAll(() => stage?.stop());
test.beforeEach(async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 860 },
    reducedMotion: 'reduce',
  });
  page = await context.newPage();
  errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await connect(page, stage.core, 'en');
  trail.length = 0;
  const from = Date.now();
  page.on('console', m => m.text().startsWith('TRAIL') && trail.push(`${Date.now() - from} ${m.text()}`));
  page.on('request', r => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/api/') && path !== '/api/artwork') trail.push(`${Date.now() - from} ${r.method()} ${path}`);
  });
  page.on('requestfinished', r => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/api/') && path !== '/api/artwork') trail.push(`${Date.now() - from}   done ${path}`);
  });
  await page.addInitScript(() => {
    for (const kind of ['mousedown', 'mouseup', 'click'])
      addEventListener(
        kind,
        e => {
          const t = e.target as HTMLElement;
          const b = t.closest?.('button');
          console.log('TRAIL', kind, t.tagName, b?.textContent, b?.disabled, location.hash);
        },
        true,
      );
    addEventListener('hashchange', () => console.log('TRAIL hash', location.hash));
  });
});
const trail: string[] = [];
test.afterEach(async () => {
  if (test.info().status !== test.info().expectedStatus) {
    console.log('TRAIL\n' + trail.slice(-160).join('\n'));
    console.log(page.url(), await page.locator('main').innerText({ timeout: 3000 }).catch(String));
    console.log(JSON.stringify(await stage.core.api('/roots')), JSON.stringify(await stage.core.api('/jobs?paged=true')).slice(0, 3000));
  }
  expect(errors).toEqual([]);
  await page.context().close();
});
const go = async (hash: string) => {
  await page.goto(`${ORIGIN}/${hash}`);
  await page.getByRole('navigation').first().waitFor();
};
const source = (name: string) =>
  page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) });

test('scans a source and reads what it found in Activity', async () => {
  await settled();
  game(join(AT, 'NAS/Galgame'), 'まだ見ぬ物語 体験版');
  await go('#/sources');
  await source('NAS Galgame').getByRole('button', { name: 'Scan NAS Galgame' }).click();
  await expect(page.locator('.toast')).toContainText('Scanning NAS Galgame');
  await expect(source('NAS Galgame').locator('.source-facts')).toContainText('1 new resource, 2 new files');
  await page.getByRole('navigation').first().getByRole('button', { name: 'Activity' }).click();
  const row = page.locator('.past-row').filter({ hasText: '1 new resource, 2 new files' });
  await expect(row).toContainText('Scanned NAS Galgame');
  await row.getByRole('button', { name: /Scanned NAS Galgame/ }).click();
  await expect(row.locator('.past-details')).toContainText('files checked');
});

test('adds a folder without touching it, scans it later, and follows it when it moves', async () => {
  await settled();
  const folder = join(AT, 'Doujin'),
    moved = join(AT, 'Doujin moved');
  game(folder, 'ひとりあそび');
  await go('#/sources');
  await page.getByRole('button', { name: 'Add a source' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Type a path instead' }).click();
  await sheet.getByLabel('Folder path').fill(join(AT, 'nowhere'));
  await sheet.getByRole('button', { name: 'Add and scan' }).click();
  await expect(sheet.getByRole('alert')).toContainText('can’t be added');
  await sheet.getByLabel('Folder path').fill(folder);
  await sheet.getByLabel(/Only add it for now/).check();
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  const card = source('Doujin');
  await expect(card).toContainText('Off');

  await card.getByRole('button', { name: 'Scan Doujin' }).click();
  await expect(card).toContainText('1 resource');
  renameSync(folder, moved);
  await page.reload();
  await expect(card.getByRole('status')).toContainText('can’t be reached');
  await expect(card.getByRole('button', { name: 'Scan Doujin' })).toBeDisabled();

  await go('#/tasks');
  await expect(page.getByRole('region', { name: 'Needs you' })).toContainText('Doujin can’t be reached');
  await page.getByRole('button', { name: 'Go to source' }).click();
  await settled();
  await card.getByRole('status').getByRole('button', { name: 'Change location' }).click();
  await sheet.getByLabel('New folder').fill(moved);
  await sheet.getByRole('button', { name: 'Compare' }).click();
  await expect(sheet).toContainText('2 / 2');
  await sheet.getByRole('button', { name: 'Use this folder' }).click();
  await expect(card).toContainText('Online');
  await expect(card.getByRole('status')).toContainText('2 files need checking again');
  await card.getByRole('button', { name: 'Scan Doujin' }).click();
  await expect(card.getByRole('status')).toHaveCount(0);
});

test('sets a problem aside, finds it again, and hands unmatched files to Organize', async () => {
  await settled();
  await go('#/tasks');
  const needs = page.getByRole('region', { name: 'Needs you' });
  const unmatched = needs
    .getByRole('listitem')
    .filter({ hasText: /have no work yet/ })
    .first();
  await unmatched.getByRole('button', { name: /^Show: / }).click();
  const item = unmatched.locator('.cause-items > li').filter({ hasText: 'RJ990777' });
  await item.getByRole('button', { name: /^More for/ }).click();
  await item.getByRole('button', { name: 'Set aside' }).click();
  await expect(page.locator('.toast')).toContainText('1 item set aside');
  await expect(item).toHaveCount(0);
  await needs.getByRole('radio', { name: 'Set aside' }).click();
  const aside = needs.locator('.cause').filter({ hasText: '1 resource has no work yet' });
  await aside.getByRole('button', { name: /^More for: / }).click();
  await aside.getByRole('button', { name: 'Bring back' }).click();
  await expect(needs).toContainText('Nothing is set aside');
  await needs.getByRole('radio', { name: 'To do' }).click();
  await needs.getByRole('button', { name: 'Match them' }).click();
  await expect(page).toHaveURL(/#\/organize$/);
});
