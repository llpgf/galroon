// What people do every day, driven through the real page against a real Core.
import { expect, test, type Page } from '@playwright/test';
import type { Work } from '../../src/core/api.ts';
import { ORIGIN, connect, setStage, type Stage } from './stage.ts';

let stage: Stage, page: Page, errors: string[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'flows');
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
  await page.getByRole('navigation').first().waitFor();
};
const cards = () => page.locator('.work-grid .work-card');
const byTitle = async (title: string) =>
  (await stage.core.api<Work[]>('/works')).find(work => work.title === title)!;

test('finds a work from anywhere with the keyboard and comes back', async () => {
  await go('#/stats');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Clover');
  await expect(page.getByRole('option').first()).toContainText('Clover Garden');
  await page.getByRole('combobox').fill('硝子');
  await expect(page.getByRole('group', { name: '1 work' }).getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('硝子の街のソナタ');
  await expect(page).toHaveURL(/#\/stats\/work\//);
  await page.goBack();
  await expect(page.locator('.page-bar h1')).toHaveText('Statistics');
});

test('finds people, characters and studios by any name, and opens them over the page', async () => {
  await go('#/stats');
  const find = async (words: string) => {
    if (!(await page.getByRole('combobox').isVisible())) await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill(words);
  };
  const people = page.getByRole('group', { name: 'Voices and staff' }).getByRole('option');
  // The alias is only in the biography, which Core downloads in the background.
  await expect(async () => {
    await find('');
    await find('佐藤诗乃');
    await expect(people).toHaveCount(1, { timeout: 1500 });
  }).toPass({ timeout: 60_000 });
  await expect(people).toContainText('Also known as 佐藤 詩乃');
  await expect(page.getByRole('group', { name: /work/ }).getByRole('option').first()).toContainText(
    '佐藤 詩乃',
  );
  await people.click();
  await expect(page.locator('dialog.palette')).toHaveCount(0);
  await expect(page.locator('.page:visible h1')).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).first().click();
  await expect(page.locator('.page-bar h1')).toHaveText('Statistics');

  // A Chinese title from VNDB, in the other script.
  await expect(async () => {
    await find('');
    await find('玻璃之城奏鳴曲');
    await expect(page.getByRole('option').first()).toContainText('硝子の街のソナタ', { timeout: 1500 });
  }).toPass({ timeout: 30_000 });
  // The collection finds the same.
  await page.keyboard.press('Escape');
  await go('#/library');
  await page.locator('.collection-search input').fill('佐藤诗乃');
  await page.keyboard.press('Enter');
  await expect(page.locator('.page-bar')).not.toContainText('39');
  await expect(cards().first()).toBeVisible();
});

test('says that a search did not arrive instead of finding nothing', async () => {
  await go('#/stats');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('Clover');
  await expect(page.getByRole('option').first()).toContainText('Clover Garden');
  await page.waitForLoadState('networkidle');
  await page.route('**/api/search?**', route => route.abort());
  await page.getByRole('combobox').fill('遺');
  await expect(page.locator('.palette [role="alert"]')).toContainText('did not get through');
  await expect(page.locator('.palette-empty')).toHaveCount(0);
  await expect(page.getByText('Failed to fetch')).toHaveCount(0);
  await expect(page.locator('.notice-danger')).toHaveCount(0);
  await page.unroute('**/api/search?**');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('.palette [role="alert"]')).toHaveCount(0);
  await expect(page.locator('.palette-empty')).toContainText('遺');
});

test('opens a link to a work directly, also after a reload', async () => {
  const work = await byTitle('夏空のアステリズム');
  await go(`#/library/work/${work.id}`);
  await expect(page.locator('.work-info h1')).toHaveText(work.title);
  await page.reload();
  await expect(page.locator('.work-info h1')).toHaveText(work.title);
  // There is no earlier page in this tab, so Back leads to the collection.
  await page.locator('.page-bar').getByRole('button', { name: 'Back' }).click();
  await expect(cards().first()).toBeVisible();
});

test('keeps its place in the collection when returning from a work', async () => {
  await go('#/library');
  await expect(cards().first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 900));
  await page.waitForTimeout(200);
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(400);
  await cards().nth(16).locator('.work-card-open').click();
  await expect(page.locator('.work-info h1')).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.goBack();
  await expect(cards().first()).toBeAttached();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(before, -1);
});

test('narrows the collection by status, studio and tag, and clears again', async () => {
  await go('#/library');
  const all = await cards().count();
  await page.getByRole('radio', { name: /^Completed/ }).click();
  await expect(cards()).toHaveCount(13);
  await page.getByRole('button', { name: /^Filters/ }).click();
  const studio = page
    .locator('.facet', { hasText: 'Clover Garden' })
    .getByRole('button', { name: /Clover Garden/ });
  await studio.click();
  await expect.poll(() => cards().count()).toBeLessThan(13);
  for (const by of await page.locator('.work-grid .work-card-by').allTextContents())
    expect(by).toBe('Clover Garden');
  await page.locator('.filter-chips').getByRole('button', { name: 'Clear filters' }).click();
  await expect(cards()).toHaveCount(all);
});

test('changes a status from the grid and shows it everywhere', async () => {
  const work = await byTitle('白昼夢ラジオ');
  expect(work.status).toBe('none');
  await go('#/library');
  const card = page.locator(`.work-grid [data-work-id="${work.id}"]`);
  await card.locator('.work-card-open').hover();
  await card.getByRole('button', { name: /No status/ }).click();
  await card.getByRole('button', { name: 'Playing', exact: true }).click();
  await expect(card.locator('.status-dot')).toHaveAttribute('data-status', 'playing');
  await expect.poll(async () => (await byTitle(work.title)).status).toBe('playing');
  await expect(page.getByRole('radio', { name: /^Playing/ })).toContainText('6');
});

test('rates, favourites and annotates a work', async () => {
  const title = 'コトリの森の魔女';
  const { id } = await byTitle(title);
  await go(`#/library/work/${id}`);
  const actions = page.locator('.work-actions');
  await actions.getByRole('button', { name: /rating/i }).click();
  await page.locator('.rating-scale').getByRole('button', { name: '9' }).click();
  await expect(actions.locator('.rating-picker')).toContainText('9');
  const favorite = actions.getByRole('button', { name: 'Favourites' });
  const was = await favorite.getAttribute('aria-pressed');
  await favorite.click();
  await expect(favorite).not.toHaveAttribute('aria-pressed', was!);
  await page.getByRole('textbox', { name: 'Your notes' }).fill('Route order: K, M, S');
  await page.locator('#work-notes').getByRole('button', { name: 'Save' }).click();
  await expect
    .poll(async () => {
      const work = await stage.core.api<Work>(`/works/${id}`);
      return [work.personal_rating, String(work.favorite), work.notes];
    })
    .toEqual([90, String(was !== 'true'), 'Route order: K, M, S']);
});

test('shows every cover, whether or not it was already cached', async () => {
  await go('#/');
  await expect(page.locator('.home-hero-cover .cover-frame[data-shape]')).toBeVisible();
  await page.getByRole('navigation').first().getByRole('button', { name: 'Collection' }).click();
  await expect(cards().first()).toBeVisible();
  const covered = page.locator('.work-grid .work-card').filter({ has: page.locator('.cover-art') });
  await expect.poll(() => covered.count()).toBeGreaterThan(10);
  await expect
    .poll(() => page.locator('.work-grid .cover-frame:not([data-shape]) .cover-art').count())
    .toBe(0);
});

test('leads from what is waiting to where it is handled', async () => {
  await go('#/');
  await page
    .getByRole('navigation', { name: 'Waiting for you' })
    .getByRole('button', { name: /To match/ })
    .click();
  await expect(page).toHaveURL(/#\/organize$/);
});
