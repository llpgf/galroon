// Settings and the way in, driven through the real page against a real Core.
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ORIGIN, connect, setStage, type Stage, ROOT } from './stage.ts';

const OUT = process.env.GALROON_UI_OUT || 'test-output/ui';
const BACKUPS = join(ROOT, 'settings-backups');
let stage: Stage, page: Page, errors: string[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'settings');
  rmSync(BACKUPS, { recursive: true, force: true });
  mkdirSync(BACKUPS, { recursive: true });
  mkdirSync(OUT, { recursive: true });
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
});
test.afterEach(async () => {
  expect(errors).toEqual([]);
  await page.context().close();
});
const go = async (hash: string) => {
  await page.goto(`${ORIGIN}/${hash}`);
  await page.locator('.settings').waitFor();
};
const sections = () => page.getByRole('navigation', { name: 'Settings categories' });
const row = (text: string) => page.locator('.set-row:visible', { hasText: text });

test('offers the old defaults once when a returning device has no explicit choices', async () => {
  await go('#/settings/appearance');
  const offer = page.getByRole('button', { name: 'Show images and text' });
  const rated = page.getByRole('switch', { name: /Hide highly rated/ });
  await expect(rated).toBeChecked();
  await page.reload();
  await offer.click();
  await expect(rated).not.toBeChecked();
  await page.reload();
  await expect(offer).toHaveCount(0);
  await expect(rated).not.toBeChecked();
});

test('migrates the old combined choice once and stores independent visibility choices', async () => {
  await page.addInitScript(() => {
    if (localStorage.getItem('galroon.hideText') === null) localStorage.setItem('galroon.safe', 'true');
  });
  await go('#/settings/appearance');
  const covers = page.getByRole('switch', { name: 'Hide cover artwork' });
  const text = page.getByRole('switch', { name: 'Collapse traits and taste analysis' });
  const rated = page.getByRole('switch', { name: /Hide highly rated/ });
  await expect(covers).toBeChecked();
  await expect(text).toBeChecked();
  await expect(rated).toBeChecked();
  await covers.click();
  await expect(text).toBeChecked();
  await rated.click();
  await page.reload();
  await expect(text).toBeChecked();
  await expect(covers).not.toBeChecked();
  await expect(rated).not.toBeChecked();
  await text.click();
  await page.reload();
  await expect(text).not.toBeChecked();
  await expect(covers).not.toBeChecked();
});

test('every section has its own address, and search leads to one setting', async () => {
  await go('#/settings');
  await sections().getByRole('link', { name: 'Backup & restore' }).click();
  await expect(page).toHaveURL(/#\/settings\/backup$/);
  await expect(page.getByRole('heading', { name: 'Automatic backups' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Automatic backups' })).toBeVisible();
  await sections().getByRole('link', { name: 'About' }).click();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Automatic backups' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Find a setting' }).fill('password');
  await page.getByRole('link', { name: /Owner password/ }).click();
  await expect(page).toHaveURL(/#\/settings\/devices$/);
  await expect(row('Owner password').getByRole('button')).toBeFocused();
});

test('a section opens at its top, and Back returns to where it was left', async () => {
  await page.setViewportSize({ width: 1100, height: 520 });
  await go('#/settings/shortcuts');
  const bottom = () =>
    page.evaluate(() => {
      window.scrollTo(0, 9999);
      return window.scrollY;
    });
  await expect.poll(bottom).toBeGreaterThan(100);
  const left = await bottom();
  await sections().getByRole('link', { name: 'About' }).click();
  await expect(page.locator('.about-head')).toBeVisible();
  // Every place the page takes while the section comes back, not only the one it ends at.
  await page.evaluate(() => {
    const seen: number[] = ((window as unknown as { seen: number[] }).seen = []);
    const look = () => {
      seen.push(window.scrollY);
      requestAnimationFrame(look);
    };
    look();
  });
  await sections().getByRole('link', { name: 'Keyboard shortcuts' }).click();
  await expect(page.locator('[data-section="shortcuts"]')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => Math.max(...(window as unknown as { seen: number[] }).seen))).toBe(0);
  expect(await bottom()).toBe(left);
  await sections().getByRole('link', { name: 'About' }).click();
  await expect(page.locator('.about-head')).toBeVisible();
  await page.goBack();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(left);
});

test('a section is there at once, without a placeholder first', async () => {
  await go('#/settings');
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { gaps: string[] }).gaps = []);
    new MutationObserver(() => {
      const section = document.querySelector<HTMLElement>('.settings-section:not([hidden])');
      if (section?.querySelector('.skeleton-panel')) seen.push(section.dataset.section!);
    }).observe(document.body, { childList: true, subtree: true });
  });
  for (const name of ['Library care', 'Backup & restore', 'Keyboard shortcuts', 'Core']) {
    await sections().getByRole('link', { name, exact: true }).click();
    await expect(page.locator('.settings-section:not([hidden]) .set-group').first()).toBeVisible();
  }
  expect(await page.evaluate(() => (window as unknown as { gaps: string[] }).gaps)).toEqual([]);
});

test('theme and language change at once and stay', async () => {
  await go('#/settings');
  await page.locator('.theme-choice').getByRole('radio', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByLabel('Interface language').selectOption('zh-TW');
  await expect(page.locator('.page-bar h1')).toHaveText('設定');
  await page.getByLabel('介面語言').selectOption('en');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.page-bar h1')).toHaveText('Settings');
});

test('speaks the language of the system before anyone is signed in', async ({ browser }) => {
  for (const [locale, language, words] of [
    ['zh-SG', 'zh-CN', '登录收藏'],
    ['zh-HK', 'zh-TW', '登入收藏'],
    ['ja-JP', 'ja', 'コレクションにサインイン'],
    ['fr-FR', 'en', 'Sign in to your collection'],
  ]) {
    const context = await browser.newContext({ locale });
    const fresh = await context.newPage();
    await fresh.goto(ORIGIN + '/');
    await expect(fresh.locator('html')).toHaveAttribute('lang', language);
    await expect(fresh.getByRole('heading', { level: 1 })).toHaveText(words);
    await context.close();
  }
});

test('backs up to a folder, lists it, and deletes it only after asking', async () => {
  await go('#/settings/backup');
  await expect(page.getByText('No backups yet.')).toBeVisible();
  await page.getByRole('button', { name: /^Back up to a folder/ }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Folder', { exact: true }).fill(BACKUPS);
  await sheet.getByRole('button', { name: /^Back up to a folder/ }).click();
  const made = row(BACKUPS);
  await expect(made).toHaveCount(1, { timeout: 20_000 });
  expect(readdirSync(BACKUPS)).toHaveLength(1);
  const remove = async () => {
    await made.getByRole('button', { name: /^More options/ }).click();
    await made.getByRole('button', { name: 'Delete' }).click();
  };
  await remove();
  await made.getByRole('button', { name: 'Cancel' }).click();
  expect(readdirSync(BACKUPS)).toHaveLength(1);
  await remove();
  await made.getByRole('group').getByRole('button', { name: 'Delete' }).click();
  await expect(made).toContainText('Deleted');
  expect(readdirSync(BACKUPS)).toHaveLength(0);
});

test('schedules backups in local time', async () => {
  await go('#/settings/backup');
  await row('Automatic backups are off').getByRole('button', { name: 'Set up' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Folder', { exact: true }).fill(BACKUPS);
  await sheet.getByLabel('Time').fill('05:15');
  await sheet.getByRole('button', { name: 'Save schedule' }).click();
  await expect(row('Every day at 05:15')).toContainText(BACKUPS);
  expect((await stage.core.api('/backups/schedule')).enabled).toBe(true);
});

test('sets an owner password, pairs a device and takes the code back', async () => {
  await go('#/settings/devices');
  await page.getByRole('button', { name: 'Set owner password' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel(/^Owner password/).fill('a long demo password');
  await sheet.getByLabel(/^Repeat password/).fill('a long demo password');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await sheet.getByRole('button', { name: 'Enable browser access' }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: 'Pair a device' }).click();
  await sheet.getByLabel('Device name').fill('Kitchen tablet');
  await sheet.getByRole('radio', { name: /^Browser/ }).check();
  await sheet.getByRole('button', { name: 'Create pairing code' }).click();
  await expect(sheet.locator('.pair-code > strong')).toHaveText(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){2}$/);
  await sheet.getByRole('button', { name: 'Done' }).click();
  await row('Kitchen tablet').getByRole('button', { name: 'Cancel code' }).click();
  await expect(row('Kitchen tablet')).toHaveCount(0);
});

test('pairs an assistant, and what is ticked is what it may do', async () => {
  await go('#/settings/assistants');
  await page.getByRole('button', { name: 'Pair an assistant' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Name').fill('Codex');
  await expect(sheet.getByRole('switch', { checked: true })).toHaveCount(2);
  await sheet.getByRole('switch', { name: /^Tags/ }).click();
  await expect(sheet.getByLabel('Start from')).toHaveValue('custom');
  await sheet.getByRole('button', { name: 'Create pairing code' }).click();
  const code = await sheet.locator('.pair-code > strong').textContent();
  await expect(sheet.locator('.pair-string code')).toContainText('galroon-mcp pair "');
  await sheet.getByRole('button', { name: 'Done' }).click();

  // What galroon-mcp does with the code, and then with its credential.
  const { url } = stage.core.session;
  const send = (path: string, body: unknown, token?: string) =>
    fetch(`${url}/api${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : { Origin: url }),
      },
      body: JSON.stringify(body),
    });
  const { token } = await (await send('/access/pair', { code })).json();
  const tag = (name: string) => send('/custom-tags', { name }, token).then(r => r.status);
  const list = () =>
    send('/lists', { request_id: crypto.randomUUID(), name: 'From Codex' }, token).then(r => r.status);
  expect(await tag('From Codex')).toBe(200);
  expect(await list()).toBe(403);

  // It appears by itself, and a change counts from the next request on.
  const permissions = page.getByRole('button', { name: 'Permissions of Codex' });
  await permissions.click();
  await sheet.getByLabel('Start from').selectOption('read');
  await expect(sheet.getByRole('switch', { checked: true })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(row('Codex').first()).toContainText('Read only');
  expect(await tag('Another')).toBe(403);
  await go('#/settings/devices');
  await expect(row('Codex')).toHaveCount(0);
  await go('#/settings/assistants');
  await page.getByRole('button', { name: 'More options for Codex' }).click();
  await page.locator('.menu-item', { hasText: 'Revoke access' }).click();
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(permissions).toHaveCount(0);
  expect(await tag('Another')).toBe(401);
});

test('keeps what was typed while Core is away and carries on when it is back', async () => {
  await go('#/settings/collection');
  await page.getByLabel('Collection name').fill('Night shelf');
  await page.evaluate(() => {
    const shell = (window as any).__TAURI_INTERNALS__;
    const session = shell.invoke;
    shell.invoke = async (command: string) => {
      if ((window as any).away) throw 'Connection refused';
      return session(command);
    };
    (window as any).away = true;
  });
  await page.route(`${ORIGIN}/api/**`, route =>
    page.evaluate(() => (window as any).away).then(away => (away ? route.abort() : route.fallback())),
  );
  const banner = page.locator('.connection-banner');
  await expect(banner).toContainText("Can't reach Core", { timeout: 20_000 });
  await page.evaluate(() => {
    (window as any).away = false;
  });
  await expect(banner).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByLabel('Collection name')).toHaveValue('Night shelf');
  await row('Collection name').getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.side-status')).toContainText('Night shelf');
});

test('the interval of update checks is kept, and hidden while checks are off or Core has no choice', async () => {
  const kept = () =>
    stage.core
      .api<{ enabled: boolean; interval_days: number }>('/updates')
      .then(u => [u.enabled, u.interval_days]);
  await go('#/settings/about');
  const every = page.getByRole('radiogroup', { name: 'Check every' });
  await expect(every.getByRole('radio', { name: 'Day', exact: true })).toBeChecked();
  await every.getByRole('radio', { name: '30 days' }).click();
  await expect(every.getByRole('radio', { name: '30 days' })).toBeChecked();
  expect(await kept()).toEqual([true, 30]);
  const automatic = page.getByRole('switch', { name: 'Automatically check for updates' });
  await automatic.click();
  await expect(every).toHaveCount(0);
  await automatic.click();
  await expect(every.getByRole('radio', { name: '30 days' })).toBeChecked();
  expect(await kept()).toEqual([true, 30]);
  // A Core from before the setting does not name an interval.
  await page.route('**/api/updates', async route => {
    const { interval_days: _, ...older } = await stage.core.api('/updates');
    await route.fulfill({ json: older });
  });
  await page.reload();
  await expect(automatic).toBeChecked();
  await expect(every).toHaveCount(0);
});

test('About leads to the project, its license and feedback, and shows the data folder', async () => {
  await go('#/settings/about');
  const leads = (text: string) => row(text).getByRole('link').getAttribute('href');
  expect(await leads('Project page')).toBe('https://github.com/llpgf/galroon');
  expect(await leads('License')).toBe('https://github.com/llpgf/galroon/blob/master/LICENSE');
  expect(await leads('Third-party components')).toContain('/third-party/README.md');
  expect(await leads('Feedback')).toMatch(/\/issues\/new\?body=.*Core%20/);
  await page.evaluate(() => {
    const shell = (window as any).__TAURI_INTERNALS__;
    const before = shell.invoke;
    shell.invoke = async (command: string, args: { path: string }) => {
      if (command !== 'reveal_in_folder') return before(command, args);
      (window as any).revealed = args.path;
    };
  });
  await row('Data folder').getByRole('button', { name: 'Open folder' }).click();
  expect(await page.evaluate(() => (window as any).revealed)).toBe(join(ROOT, 'settings', 'state'));
});

test('names the folders of the library, and one studio by hand', async () => {
  await go('#/settings/care');
  const words = page.getByLabel('Language of folder names');
  await expect(words).toHaveValue('');
  await words.selectOption('ja');
  await expect(words).toHaveValue('ja');
  await row('Studio folders').getByRole('button', { name: 'Show' }).click();
  const list = page.getByRole('list', { name: 'Studio folders' });
  const first = list.getByRole('listitem').first(),
    studio = (await first.locator('strong').textContent())!;
  const name = first.getByLabel(`Folder of ${studio}`);
  await name.fill('a/b');
  await name.press('Enter');
  await expect(page.getByText('This name cannot be used for a folder')).toBeVisible();
  await name.fill('My folder');
  await first.getByRole('button', { name: 'Save' }).click();
  await expect(first.getByRole('button', { name: 'Use its own name' })).toBeVisible();
  const batch = await stage.core.api<{ items: { target: string }[] }>('/plans/organize/batch');
  expect(batch.items.some(item => item.target.startsWith('My folder/['))).toBe(true);
  await list.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(OUT, 'settings-filing.png') });
  await first.getByRole('button', { name: 'Use its own name' }).click();
  await expect(name).toHaveValue(studio);
});

test('artwork progress survives navigation, a slow library read and completion', async () => {
  const job = {
    id: 'offline',
    kind: 'artwork',
    state: 'running',
    processed: 17,
    discovered: 39,
    errors: 0,
    message: '',
  };
  await page.route('**/api/jobs?paged=true', route => route.fulfill({ json: { items: [job], next: null } }));
  let hold: Promise<void> | undefined;
  await page.route('**/api/artwork/offline', async route => {
    expect(route.request().method()).toBe('GET');
    await hold;
    await route.fulfill({ json: { images: 84, profiles: 42, bytes: 1234, job } });
  });
  await go('#/settings/collection');
  const panel = page.locator('#setting-offline-artwork');
  const progress = panel.getByRole('progressbar');
  await expect(panel).toContainText('84 pictures');
  await expect(progress).toHaveAttribute('value', '17');
  await page.locator('.nav-item[data-view="home"]').first().click();
  await expect(panel).toHaveCount(0);
  let finish!: () => void;
  hold = new Promise(resolve => (finish = resolve));
  await page.goBack();
  await expect(panel.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(progress).toHaveAttribute('value', '17');
  job.processed = 23;
  finish();
  await expect(progress).toHaveAttribute('value', '23');
  job.state = 'completed';
  job.processed = job.discovered;
  await page.reload();
  await expect(panel).toContainText('39 / 39');
  await expect(progress).toHaveAttribute('value', '39');
  await expect(panel.getByRole('button', { name: 'Download missing' })).toBeEnabled();
});
