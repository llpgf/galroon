// The monthly batch: match what arrived, file it, take it back, and set duplicates aside. Real files on disk.
import { unlinkSync, writeFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { works } from './demo/catalog.ts';
import { ORIGIN, connect, setStage, type Stage, ROOT } from './stage.ts';

const OUT = process.env.GALROON_UI_OUT || 'test-output/ui';
const HOME = join(ROOT, 'organize');
const FILED = join(HOME, 'Filed'),
  ASIDE = join(HOME, 'Aside');
let stage: Stage, page: Page, errors: string[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  rmSync(HOME, { recursive: true, force: true });
  stage = await setStage(browser, 'organize');
  // Automatic matching starts with the first visit and would change the list while it is being worked through.
  await stage.core.api('/matching/start', {});
  // Saving artwork runs alongside anything; every other task holds file moves back.
  const working = async () =>
    (await stage.core.api<{ items: { kind: string; state: string }[] }>('/jobs?paged=true')).items.filter(
      job => job.kind !== 'artwork' && ['queued', 'running'].includes(job.state),
    ).length;
  await expect.poll(working, { timeout: 90_000 }).toBe(0);
  mkdirSync(FILED, { recursive: true });
  mkdirSync(ASIDE, { recursive: true });
  mkdirSync(OUT, { recursive: true });
});
test.afterAll(() => stage?.stop());
test.beforeEach(async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'dark',
  });
  page = await context.newPage();
  errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await connect(page, stage.core, 'zh-TW');
  // The system folder dialog always answers with the same folder.
  await page.addInitScript(folder => {
    const tauri = (window as any).__TAURI_INTERNALS__,
      invoke = tauri.invoke;
    tauri.invoke = (command: string, args: unknown) =>
      command === 'plugin:dialog|open' ? Promise.resolve(folder) : invoke(command, args);
  }, ASIDE);
});
test.afterEach(async () => {
  expect(errors).toEqual([]);
  await page.context().close();
});
/** Core paces its questions to VNDB, so an answer can take a few seconds. */
const ANSWER = { timeout: 20_000 };
/** A move waits for running tasks. */
const MOVED = { timeout: 25_000 };
const go = async (hash: string) => {
  await page.goto(`${ORIGIN}/${hash}`);
  await page.getByRole('navigation').first().waitFor();
};
const shot = async (name: string) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 82 });
};
const tab = (name: string) => page.getByRole('tab', { name: new RegExp('^' + name) });
type Part = {
  id: string;
  path: string;
  revision: number;
  work_id: string | null;
  bindings: { role: string }[];
};
const part = async (name: string) =>
  (await stage.core.api<Part[]>('/resources')).find(r => r.path.endsWith(name))!;
const saves = (work: string) =>
  page.locator('.file-group', { hasText: work }).locator('.file-row', { hasText: 'セーブ' });

test('leads from the home page to the stage that is waiting', async () => {
  await go('#/');
  const strip = page.getByRole('navigation', { name: '待處理' });
  await strip.locator('[data-step="file"]').click();
  await expect(tab('待歸檔')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.file-group').first()).toBeVisible();
  await page.goBack();
  await strip.locator('[data-step="match"]').click();
  await expect(tab('待配對')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.inbox-list button').first()).toBeVisible();
});

test('finds a work by its folder, and a folder that has no work yet', async () => {
  await go('#/');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('夏空のアステリズム 店舗特典');
  await expect(page.locator('.palette [role="option"]').first()).toContainText(
    '檔案：夏空のアステリズム 店舗特典',
  );
  await page.locator('.palette-input input').fill('rj990777');
  const waiting = page.getByRole('group', { name: '待配對的檔案' }).getByRole('option');
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText('RJ990777');
  await page.keyboard.press('Enter');
  await expect(tab('待配對')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.match-panel h2')).toHaveText('RJ990777');
  await expect(page.locator('.inbox-list button')).toHaveCount(1);
});

test('works through unmatched folders with the keyboard, and takes one back', async () => {
  await go('#/organize');
  const items = page.locator('.inbox-list button');
  await expect(items.first()).toBeVisible();
  const count = await items.count();
  expect(count).toBe(7);
  await items.filter({ hasText: '硝子の街' }).click();
  await expect(page.locator('.finder-best h3')).toHaveText('硝子の街のソナタ', ANSWER);
  // Only part of the title matches, so nothing is accepted until a person says so.
  await expect(page.locator('.finder-best .btn-primary')).toHaveCount(0);
  await page.getByRole('searchbox', { name: '標題或原文名稱' }).fill('硝子の街のソナタ');
  await page.keyboard.press('Enter');
  await expect(page.locator('.finder-best .btn-primary')).toBeVisible(ANSWER);
  await page.locator('.match-panel h2').focus();
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await expect(page.locator('.match-trail')).toContainText('硝子の街のソナタ');
  await expect(items).toHaveCount(count - 1);
  await expect.poll(async () => (await part('硝子の街 初回限定版')).work_id).toBeTruthy();
  // Focus moved to the next one, so the work can go on from the keyboard.
  await expect(page.locator('.match-panel h2')).toBeFocused();
  const second = await page.locator('.match-panel h2').textContent();
  await page.keyboard.press('l');
  await expect(items.last()).toContainText(second!);
  await page.locator('.match-trail').getByRole('button', { name: '復原' }).click();
  await expect(items).toHaveCount(count);
  expect((await part('硝子の街 初回限定版')).work_id).toBeNull();
});

test('files parts under their work, shows where, and puts them back', async () => {
  await go('#/organize');
  await tab('待歸檔').click();
  const groups = page.locator('.file-group');
  await expect(groups.first()).toBeVisible();
  const row = saves('夏空のアステリズム');
  await expect(row.locator('.file-target')).toContainText('存檔');
  // Studio, date and title, type, and the file's own name. The language of the folders is only asked the first time.
  await expect(row.locator('.file-target bdi')).toHaveCount(4);
  await expect(row.locator('.file-target bdi').nth(1)).toHaveText(
    /^\[\d{4}-\d{2}-\d{2}\] 夏空のアステリズム$/,
  );
  const language = page.getByLabel('檔案樹語言');
  await language.selectOption('ja');
  await expect(row.locator('.file-target')).toContainText('セーブデータ');
  await language.selectOption('zh-TW');
  await expect(row.locator('.file-target')).toContainText('存檔');
  // Everything is chosen to begin with. Keep two save files only.
  await page.getByRole('checkbox', { name: '全部選取' }).click();
  await row.getByRole('checkbox').check();
  await saves('ノクターン・レゾナンス').getByRole('checkbox').check();
  const start = page.locator('.file-dock .btn-primary');
  await expect(start).toHaveText('歸檔 2 項');
  await expect(start).toBeDisabled();
  await page.locator('.file-destination input').fill(FILED);
  await shot('organize-file-chosen-dark');
  await start.click();
  await expect(page.locator('.file-report')).toContainText('已歸檔 2 項', MOVED);
  await expect(row).toHaveCount(0);
  await expect(page.locator('.file-into')).toContainText('Filed');
  await expect(language).toHaveCount(0);
  await shot('organize-filed-dark');
  const moved = await part('全CGセーブデータ.zip');
  expect(moved).toBeTruthy();
  await tab('全部檔案').click();
  await expect(page.locator('.all-list li[data-state="filed"]').first()).toBeVisible();
  await tab('待歸檔').click();
  await page.getByRole('button', { name: /復原上一批/ }).click();
  await expect(page.locator('.file-report')).toContainText('移回原處', MOVED);
  await expect(row).toHaveCount(1);
  expect(existsSync(join(HOME, 'NAS/Galgame/夏空のアステリズム 全CGセーブデータ.zip'))).toBe(true);
});

test('files what has no work only when it is picked, and puts it back', async () => {
  await go('#/organize');
  await tab('待歸檔').click();
  const loose = page.locator('.file-loose');
  await expect(loose.locator('summary')).toContainText('沒有配對作品');
  await page.getByRole('checkbox', { name: '全部選取' }).click();
  const start = page.locator('.file-dock .btn-primary');
  await expect(start).toBeDisabled();
  await loose.locator('summary').click();
  await expect(loose.locator('.hint')).toContainText('_未辨識');
  const row = loose.locator('.file-row').first();
  const name = (await row.locator('strong').textContent())!;
  await row.getByRole('checkbox').check();
  await expect(page.locator('.file-dock .file-all')).toContainText('未配對 1 項');
  await shot('organize-loose-dark');
  await page.setViewportSize({ width: 390, height: 844 });
  await row.scrollIntoViewIfNeeded();
  await shot('organize-loose-phone');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1600, height: 900 });
  await start.click();
  await expect(page.locator('.file-report')).toContainText('已歸檔 1 項', MOVED);
  await expect(loose.locator('.file-row', { hasText: name })).toHaveCount(0);
  expect(readdirSync(join(FILED, '_未辨識'))).toHaveLength(1);
  // It still waits for a match.
  await tab('待配對').click();
  await expect(page.locator('.inbox-list button', { hasText: name }).first()).toBeVisible();
  await tab('待歸檔').click();
  await page.getByRole('button', { name: /復原上一批/ }).click();
  await expect(page.locator('.file-report')).toContainText('移回原處', MOVED);
  expect(existsSync(join(FILED, '_未辨識'))).toBe(false);
});

test('changes what a part is from the list, and its folder follows', async () => {
  await go('#/organize');
  await tab('待歸檔').click();
  const row = page.locator('.file-row', { hasText: '夏空のアステリズム 店舗特典' });
  await expect(row.locator('.file-target')).toContainText('特典');
  await row.getByRole('combobox').selectOption({ label: '廣播劇／語音特典' });
  await expect(row.locator('.file-target')).toContainText('廣播劇');
  await expect.poll(async () => (await part('夏空のアステリズム 店舗特典')).bindings[0].role).toBe('drama');
  await row.getByRole('combobox').selectOption({ label: '特典' });
  await expect(row.locator('.file-target')).toContainText('特典');
});

test('suggests the clearer type of a part that was matched by hand', async () => {
  await go('#/organize');
  await tab('待配對').click();
  await page.locator('.inbox-list button', { hasText: 'コトリの森 全CG' }).click();
  await page.getByRole('searchbox', { name: '標題或原文名稱' }).fill('コトリの森の魔女');
  await page.keyboard.press('Enter');
  await page.locator('.finder-best .btn-primary').click();
  await expect(page.locator('.match-trail')).toContainText('コトリの森の魔女');
  await tab('待歸檔').click();
  const row = page.locator('.file-row', { hasText: 'コトリの森 全CG' });
  await row.scrollIntoViewIfNeeded();
  await expect(row.getByRole('button', { name: '改為存檔' })).toBeVisible();
  await shot('organize-file-kind-dark');
  await row.getByRole('button', { name: '改為存檔' }).click();
  await expect(row.locator('.file-target')).toContainText('存檔');
  await expect(row.locator('.file-tip')).toHaveCount(0);
});

test('reviews, approves and carries out a single move, then its undo', async () => {
  await go('#/organize');
  await tab('待歸檔').click();
  const row = saves('夏空のアステリズム');
  await row.getByRole('button', { name: /更多動作/ }).click();
  await row.getByRole('button', { name: /只檢查並移動/ }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('檢查這次移動', MOVED);
  await expect(sheet.locator('.plan-route')).toContainText('存檔');
  await shot('organize-plan-dark');
  await expect(sheet.getByRole('button', { name: /現在移動/ })).toHaveCount(0);
  await sheet.getByRole('button', { name: '核准' }).click(MOVED);
  await sheet.getByRole('button', { name: /現在移動 1 個檔案/ }).click();
  await expect(sheet.locator('.plan-state')).toHaveText('已完成', MOVED);
  await sheet.getByRole('button', { name: /復原這次移動/ }).click();
  await expect(sheet).toContainText('檢查復原', MOVED);
  await sheet.getByRole('button', { name: '核准' }).click(MOVED);
  await sheet.getByRole('button', { name: /現在移動/ }).click(MOVED);
  await expect(sheet.locator('.plan-state')).toHaveText('已完成', MOVED);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(row).toHaveCount(1);
});

test('finds copies, sets one aside and restores it', async () => {
  test.setTimeout(90_000);
  await go('#/quarantine');
  await shot('quarantine-empty-dark');
  await page.getByRole('button', { name: '開始尋找' }).click();
  const groups = page.locator('.copy-group');
  await expect(groups.first()).toBeVisible({ timeout: 60_000 });
  await shot('quarantine-found-dark');
  const spare = groups.first().locator('li:not([data-keep])').first();
  const name = (await spare.locator('strong').textContent())!;
  await spare.getByRole('button', { name: '隔離' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: '核准' }).click(MOVED);
  await sheet.getByRole('button', { name: /現在移動/ }).click(MOVED);
  await expect(sheet.locator('.plan-state')).toHaveText('已完成', MOVED);
  await page.keyboard.press('Escape');
  const aside = page.getByRole('region', { name: '已隔離的檔案' }).locator('li', { hasText: name });
  await expect(aside).toHaveCount(1);
  await shot('quarantine-aside-dark');
  await aside.getByRole('button', { name: '還原' }).click();
  await sheet.getByRole('button', { name: '核准' }).click(MOVED);
  await sheet.getByRole('button', { name: /現在移動/ }).click(MOVED);
  await expect(sheet.locator('.plan-state')).toHaveText('已完成', MOVED);
  await page.keyboard.press('Escape');
  await expect(aside.getByRole('button', { name: '還原' })).toHaveCount(0);
});

test("shows an assistant's proposal first and applies it only when accepted", async () => {
  const resource = await part('冬物語セット');
  await stage.core.api(`/resources/${resource.id}/suggestions`, {
    revision: resource.revision,
    works: ['v900033'],
    query: '冬の終わりのシンフォニア',
    rationale: '資料夾裡的說明檔提到了這部作品的名稱。',
  });
  await go('#/organize');
  await tab('待配對').click();
  await page.locator('.inbox-list button', { hasText: '冬物語セット' }).click();
  const proposal = page.getByRole('region', { name: 'AI 建議' });
  await expect(proposal).toContainText('v900033');
  await expect(proposal.getByText('說明檔')).toBeHidden();
  expect((await part('冬物語セット')).work_id).toBeNull();
  await shot('organize-assistant-dark');
  await proposal.getByRole('button', { name: '採用' }).click();
  await expect(page.locator('.inbox-list button', { hasText: '冬物語セット' })).toHaveCount(0);
  await expect.poll(async () => (await part('冬物語セット')).work_id).toBeTruthy();
});

test('browses the actual source by keyboard and sees a new file before a scan', async () => {
  const work = works.find(w => w.files[0][1] === 'dir')!;
  const folder = work.files[0][0];
  const added = join(HOME, 'NAS/Galgame', folder, 'new file.txt');
  // The first background task poll refreshes the catalog while the folder is open.
  let refresh!: () => void;
  const opened = new Promise<void>(resolve => (refresh = resolve));
  let revision = 0;
  await page.route('**/api/dashboard', async route => {
    if (revision) await opened;
    const data = await stage.core.api('/dashboard');
    await route.fulfill({ json: { ...data, revision: ++revision } });
  });
  await go('#/organize');
  await tab('檔案樹').click();
  const tree = page.locator('.file-tree');
  await tree.getByRole('button', { name: 'NAS Galgame', exact: true }).click();
  const enter = tree.locator('li').getByRole('button', { name: folder, exact: true });
  await expect(enter).toBeVisible();
  await expect(
    tree
      .locator('li')
      .filter({ has: page.getByRole('button', { name: folder, exact: true }) })
      .getByRole('button'),
  ).toHaveCount(2);
  await shot('tree-root');
  await enter.press('ArrowRight');
  const disc = tree.locator('li', { hasText: 'disc1.iso' });
  await expect(disc).toBeVisible();
  await expect(disc.getByRole('button')).toBeVisible();
  await expect(disc).toBeFocused();
  const reload = page.waitForResponse('**/api/tree?**');
  refresh();
  await reload;
  await shot('tree-folder');
  await expect(disc).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(enter).toBeVisible();
  await enter.click();
  await expect(disc).toBeVisible();
  writeFileSync(added, 'hello');
  try {
    await tree.getByRole('button', { name: '重新整理' }).click();
    const extra = tree.locator('li', { hasText: 'new file.txt' });
    await expect(extra).toContainText('多出來的檔案');
    await expect(extra).toContainText('5 B');
    await tree.getByRole('checkbox').check();
    await expect(tree.locator('li')).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(extra).toBeVisible();
    await shot('tree-phone');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(
      0,
    );
  } finally {
    unlinkSync(added);
  }
  await tree.getByRole('checkbox').uncheck();
  await disc.getByRole('button').click();
  await expect(page).toHaveURL(/\/work\//);
});
