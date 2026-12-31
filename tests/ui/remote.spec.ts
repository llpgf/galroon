// The whole way in from outside on a phone: the real program, opened with its owner commands, behind something with
// a certificate. Nothing here is told that it is a test.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { codeFrom, goOutside, HOST, PASSWORD, type Outside } from './outside.ts';
import { painted } from './stage.ts';

const OUT = process.env.GALROON_UI_OUT || 'test-output/ui';
const HOME = `https://${HOST}`;
test.describe.configure({ mode: 'serial' });
let outside: Outside, away: Browser, page: Page;
let problems: string[] = [];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  outside = await goOutside(browser);
  // The address leads to this computer; everything else about it is as it would be out there.
  away = await chromium.launch({
    channel: 'chrome',
    // A proxy set on this computer would look for the address on the internet.
    args: [`--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${outside.port}`, '--no-proxy-server'],
  });
  page = await phone();
});
test.afterAll(async () => {
  await away?.close();
  await outside?.stop();
});
test.afterEach(() => {
  const found = problems;
  problems = [];
  expect(found).toEqual([]);
});
async function phone(
  userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Mobile Safari/604.1',
) {
  const context = await away.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    locale: 'zh-TW',
    reducedMotion: 'reduce',
    ignoreHTTPSErrors: true,
    userAgent,
  });
  const page = await context.newPage();
  await page.route(/\/api\/artwork\?/, painted);
  page.on('pageerror', e => problems.push(e.message));
  // The page must not try what is not allowed out here: that would show as an error nobody asked for.
  page.on('response', r => {
    if (r.status() === 403) problems.push(`${r.request().method()} ${r.url()} was refused`);
  });
  return page;
}
async function picture(name: string) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(700);
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, `outside-${name}.jpg`), type: 'jpeg', quality: 82 });
  const sideways = await page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return scrollWidth - clientWidth;
  });
  expect(sideways, `${name} scrolls sideways`).toBeLessThanOrEqual(1);
}
const signIn = async (at: Page, code: string) => {
  await at.getByLabel('擁有者密碼').fill(PASSWORD);
  await at.getByLabel('驗證器 App 的驗證碼').fill(code);
  await at.getByRole('button', { name: '登入' }).click();
};
const visit = async (hash: string) => {
  await page.goto(`${HOME}/${hash}`);
  await page.locator('.page-bar h1').first().waitFor({ state: 'attached' });
};

test('a fresh browser uses the same visibility at each width and remembers the old phone setting', async () => {
  for (const width of [390, 700, 701, 1440]) {
    const client = await phone();
    try {
      await client.setViewportSize({ width, height: 844 });
      const visibility = () =>
        client.evaluate(() =>
          ['safe', 'hideText', 'hideRated'].map(key => localStorage.getItem('galroon.' + key)),
        );
      await client.goto(HOME);
      await expect.poll(visibility).toEqual(['false', 'false', 'false']);
      if (width === 390) {
        await client.evaluate(() => {
          localStorage.clear();
          localStorage.setItem('galroon.signIn', 'password');
        });
        await client.reload();
        await expect.poll(visibility).toEqual(['true', 'true', 'true']);
        await client.setViewportSize({ width: 1100, height: 844 });
        await client.reload();
        await expect.poll(visibility).toEqual(['true', 'true', 'true']);
      }
    } finally {
      await client.context().close();
    }
  }
});

test('a phone outside signs in with the password and a code', async () => {
  await page.goto(HOME);
  await expect(page.getByLabel('驗證器 App 的驗證碼')).toBeVisible();
  // A pairing code gets nobody in out here, so the page must not send anyone looking for one.
  await expect(page.getByText('配對碼')).toHaveCount(0);
  await picture('sign-in');
  await signIn(page, '000000');
  await expect(page.getByRole('alert')).toContainText('密碼或驗證碼不正確');
  await expect(page.getByLabel('擁有者密碼')).toHaveValue(PASSWORD);
  await picture('sign-in-refused');
  await page.getByLabel('驗證器 App 的驗證碼').fill(codeFrom(outside.key));
  await page.getByRole('button', { name: '登入' }).click();
  await expect(page.locator('nav [data-view="library"]')).toBeVisible();
  await picture('home');
  await page.reload();
  await expect(page.locator('nav [data-view="library"]')).toBeVisible();
});

test('everything it shows out there works out there', async () => {
  for (const [name, hash] of [
    ['library', '#/library'],
    ['lists', '#/lists'],
    ['tags', '#/tags'],
    ['organize', '#/organize'],
    ['tasks', '#/tasks'],
    ['sources', '#/sources'],
    ['settings', '#/settings'],
    ['devices', '#/settings/devices'],
  ]) {
    await visit(hash);
    await picture(name);
  }
  await expect(page.getByText('你正從外面連線')).toBeVisible();
  await expect(page.locator('nav [data-view="quarantine"]')).toHaveCount(0);
  await visit('#/settings');
  for (const hidden of ['備份', '翻譯', '帳號同步', 'AI 助手'])
    await expect(page.getByRole('link', { name: hidden })).toHaveCount(0);
});

test('a change made outside is there after coming back', async () => {
  await visit('#/library');
  await page.locator('.work-card-open:visible').first().click();
  const favourite = page.locator('.work-actions .favorite-toggle');
  await favourite.waitFor();
  const before = await favourite.getAttribute('aria-pressed');
  await favourite.click();
  await expect(favourite).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true');
  await picture('work');
  await page.waitForTimeout(500);
  await page.reload();
  await expect(favourite).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true');
});

test('the password manages assistants, but only at home', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'zh-TW', reducedMotion: 'reduce' });
  const home = await context.newPage();
  await home.goto(outside.home);
  await home.getByRole('radio', { name: '擁有者密碼' }).click();
  await home.locator('input[type=password]').fill(PASSWORD);
  await home.getByRole('button', { name: '登入' }).click();
  await expect(home.locator('nav [data-view="library"]')).toBeVisible();
  await home.goto(`${outside.home}/#/settings/assistants`);
  await home.getByRole('button', { name: '配對 AI 助手' }).click();
  await home.getByRole('dialog').getByLabel('名稱').fill('Claude');
  await home.getByRole('button', { name: '建立配對碼' }).click();
  await expect(home.locator('.pair-code > strong')).toHaveText(/^[A-Z0-9-]{14}$/);
  await home.getByRole('button', { name: '完成' }).click();
  await home.locator('.set-row', { hasText: '等待配對' }).getByRole('button', { name: '取消配對碼' }).click();
  await expect(home.locator('.set-row', { hasText: '等待配對' })).toHaveCount(0);
  await context.close();
  await visit('#/settings/assistants');
  await expect(page.getByRole('button', { name: '配對 AI 助手' })).toHaveCount(0);
});

test('another phone can sign the lost one out', async () => {
  const other = await phone('Mozilla/5.0 (Linux; Android 16; Pixel 10) Mobile Safari/537.36');
  await other.goto(HOME);
  await signIn(other, codeFrom(outside.key, 1));
  await expect(other.locator('nav [data-view="library"]')).toBeVisible();
  await other.goto(`${HOME}/#/settings/devices`);
  await other.getByRole('button', { name: '登出「iPhone」' }).click();
  await other.screenshot({ path: join(OUT, 'outside-sign-out-other.jpg'), type: 'jpeg', quality: 82 });
  await other
    .getByRole('group', { name: /iPhone/ })
    .getByRole('button', { name: '登出' })
    .click();
  await expect(other.getByRole('button', { name: '登出「iPhone」' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('驗證器 App 的驗證碼')).toBeVisible();
  await other.context().close();
});

test('closing it at home shuts everyone out at once', async () => {
  outside.owner('remote', 'off');
  const answer = await page.goto(HOME);
  expect(answer!.status()).toBe(403);
  problems = [];
});
