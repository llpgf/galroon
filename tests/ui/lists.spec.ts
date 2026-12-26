// Lists, statistics and tags as people use them, against a real Core.
import { expect, test, type Page } from '@playwright/test';
import { ORIGIN, connect, favour, setStage, type Stage } from './stage.ts';

let stage: Stage, page: Page, errors: string[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'lists');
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
type Saved = { id: string; name: string };
type Entry = { title: string; notes: string };
const saved = async (name: string, path = '/lists') =>
  (await stage.core.api<{ lists: Saved[] }>(path)).lists.find(list => list.name === name)!;
const entriesOf = async (name: string) =>
  (await stage.core.api<{ entries: Entry[] }>(`/lists/${(await saved(name)).id}`)).entries;
const titles = async (name: string) => (await entriesOf(name)).map(entry => entry.title);
const sheet = () => page.locator('dialog.sheet[open]');
const entries = () => page.locator('.list-entry');

test('opens a list, a work from it, and comes back to each', async () => {
  await go('#/lists');
  await page.locator('.list-tile', { hasText: '夏天要玩的' }).click();
  await expect(page.locator('.list-head h1')).toHaveText('夏天要玩的');
  await expect(entries()).toHaveCount(5);
  await entries().nth(2).locator('.work-card-open').click();
  await expect(page).toHaveURL(/#\/lists\/[^/]+\/work\//);
  await expect(page.locator('.work-info h1')).toBeVisible();
  await page.reload();
  await expect(page.locator('.work-info h1')).toBeVisible();
  await page.locator('.page-bar:visible').getByRole('button', { name: 'Back' }).click();
  await expect(page.locator('.list-head h1')).toHaveText('夏天要玩的');
  await page.reload();
  await expect(entries()).toHaveCount(5);
  await page.locator('.page-bar:visible').getByRole('button', { name: 'Back' }).click();
  await expect(page.locator('.list-tile').first()).toBeVisible();
});

test('opens a listed work that is not in the collection, and comes back', async () => {
  const outside = '星降る丘のコンパス';
  await go(`#/lists/${(await saved('等特價')).id}`);
  const card = entries().filter({ hasText: outside });
  await expect(card).toContainText('Not in your collection');
  await card.locator('.work-card-open').click();
  await expect(page.locator('h1:visible').first()).toContainText(outside);
  await expect(entries().first()).toBeHidden();
  await page.getByRole('button', { name: 'Back' }).locator('visible=true').first().click();
  await expect(page.locator('.list-head h1')).toHaveText('等特價');
  await expect(card).toBeVisible();
});

test('puts a list in order with the keyboard and by dragging', async () => {
  const [a, b, c, d] = await titles('音樂神作');
  await go(`#/lists/${(await saved('音樂神作')).id}`);
  await expect(entries()).toHaveCount(4);
  const grip = entries().first().locator('.list-entry-grip');
  await grip.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(entries().nth(2).locator('.list-entry-grip')).toBeFocused();
  await expect(entries().nth(2)).toContainText(a);
  await expect.poll(() => titles('音樂神作')).toEqual([b, c, a, d]);
  const first = (await entries().first().boundingBox())!;
  await entries()
    .nth(3)
    .dragTo(entries().first(), { targetPosition: { x: 12, y: first.height / 3 } });
  await expect.poll(() => titles('音樂神作')).toEqual([d, b, c, a]);
  await expect(entries().first()).toContainText(d);
});

test('makes a list, adds works, notes one and removes another', async () => {
  await go('#/lists');
  await page.getByRole('button', { name: 'New list' }).click();
  await page.getByRole('button', { name: /Manual list/ }).click();
  await expect(sheet().getByRole('textbox', { name: 'List name' })).toBeFocused();
  await page.keyboard.type('Rainy days');
  await page.keyboard.press('Enter');
  await expect(page.locator('.list-head h1')).toHaveText('Rainy days');
  await page.getByRole('button', { name: 'Add works' }).click();
  const rows = sheet().locator('.pick-row');
  for (const index of [0, 1, 2]) await rows.nth(index).click();
  await sheet().getByRole('button', { name: 'Add 3 works' }).click();
  await expect(entries()).toHaveCount(3);
  await entries().first().hover();
  await entries()
    .first()
    .getByRole('button', { name: /^More for/ })
    .click();
  await page.getByRole('button', { name: /^Note/ }).click();
  await page.keyboard.type('Start here');
  await sheet().getByRole('button', { name: 'Save' }).click();
  await expect(entries().first()).toContainText('Start here');
  await entries().nth(1).hover();
  await entries()
    .nth(1)
    .getByRole('button', { name: /^More for/ })
    .click();
  await page.getByRole('button', { name: 'Remove from list' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(entries()).toHaveCount(2);
  expect((await entriesOf('Rainy days')).map(entry => entry.notes)).toEqual(['Start here', '']);
});

test('writes a rule, sees its count, and gets a list that fills itself', async () => {
  await go('#/lists');
  await page.getByRole('button', { name: 'New list' }).click();
  await page.getByRole('button', { name: /Smart list/ }).click();
  await page.keyboard.type('Dropped ones');
  await sheet().getByRole('button', { name: 'Want to play' }).click();
  await expect(sheet().locator('.rule-count')).toHaveText(/Fill in every condition/);
  await sheet().getByRole('button', { name: 'Dropped' }).click();
  await expect(sheet().locator('.rule-count')).toHaveText('2 works match');
  await sheet().getByRole('button', { name: 'Create list' }).click();
  await expect(page.locator('.list-head h1')).toHaveText('Dropped ones');
  await expect(page.locator('.rule-summary')).toHaveText('Play status is Dropped');
  await expect(entries()).toHaveCount(2);
  await expect(page).toHaveURL(/#\/lists\/smart\//);
});

test('adds a work to the list used last, or to one made on the way', async () => {
  const works = await stage.core.api<{ id: string; title: string }[]>('/works');
  const work = works.find(w => w.title === '白昼夢ラジオ')!;
  await go(`#/library/work/${work.id}`);
  const open = () => page.locator('.work-actions').getByRole('button', { name: 'Add to list' }).click();
  await open();
  await page.keyboard.type('Radio');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText('Radio');
  await expect.poll(() => titles('Radio')).toEqual([work.title]);
  await open();
  await expect(sheet().locator('.pick-row').first()).toContainText('Radio');
  await expect(sheet().locator('.pick-row').first()).toHaveAttribute('aria-pressed', 'true');
});

const year = (name: string) =>
  page.locator('.stats-columns').getByRole('button', { name: new RegExp(`^${name}:`) });
const showWorks = () => page.locator('.stats-scope').getByRole('button', { name: /^Show \d+ works?$/ });
test('narrows the statistics by what is clicked, and opens those works', async () => {
  await go('#/stats');
  await year('2018').click();
  await expect(showWorks()).toHaveText('Show 3 works');
  await expect(year('2018')).toHaveAttribute('aria-pressed', 'true');
  // The chart that was clicked still shows every year; the others follow it.
  await expect(year('2017')).toHaveAccessibleName('2017: 2 works');
  await page
    .locator('.stats-legend')
    .getByRole('button', { name: /^Want to play/ })
    .click();
  await expect(showWorks()).toHaveText('Show 2 works');
  await expect(page.locator('.stats-columns')).toContainText('2017: 0 works');
  await showWorks().click();
  await expect(page).toHaveURL(/#\/library$/);
  await expect(page.locator('.filter-chips')).toContainText('2018');
  await expect(page.locator('.work-grid .work-card')).toHaveCount(2);
  // The way back finds the page as it was left.
  await page.goBack();
  await expect(showWorks()).toHaveText('Show 2 works');
  await page.getByRole('button', { name: 'Remove 2018 filter' }).click();
  await expect(showWorks()).toHaveText('Show 9 works');
  await page
    .locator('.stats-legend')
    .getByRole('button', { name: /^Want to play/ })
    .click();
  await expect(showWorks()).toHaveText('Show 39 works');
});

test('compares ratings with VNDB and Bangumi, and opens the works', async () => {
  await go('#/stats');
  const ratings = page.locator('.stats-section', { has: page.locator('#stats-ratings') });
  await expect(ratings).toContainText('36 of 39 works are on VNDB, 36 with a score.', { timeout: 20_000 });
  const gem = ratings.locator('.stats-gem').first();
  await expect(gem.getByRole('link')).toHaveAttribute('href', /^https:\/\/vndb\.org\/v\d+$/);
  await ratings.getByRole('radio', { name: 'Bangumi' }).click();
  await expect(ratings).toContainText('29 of 39 works are on Bangumi, 29 with a score.');
  await expect(gem.getByRole('link')).toHaveAttribute('href', /^https:\/\/bgm\.tv\/subject\/\d+$/);
  const gap = ratings.locator('.stats-gaps li button').first();
  const title = await gap.locator('span').innerText();
  await gap.click();
  await expect(page.locator('.work-info h1')).toHaveText(title);
  await page.goBack();
  await expect(ratings.getByRole('radio', { name: 'Bangumi' })).toBeChecked();
});

test('ranks studios and people in the order that is asked for', async () => {
  await go('#/stats');
  const rows = page.locator('.stats-table tbody tr');
  await page.locator('.stats-table').getByRole('button', { name: 'Size' }).click();
  await expect(page.locator('.stats-table th[aria-sort]')).toHaveText('Size');
  const sizes = await rows.locator('[data-column="bytes"]').allInnerTexts();
  const numbers = sizes.map(size => parseFloat(size));
  expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
  await page.locator('.stats-tabs').getByRole('button', { name: 'Voice' }).click();
  await expect(rows.first()).toBeVisible({ timeout: 20_000 });
  const name = await rows.first().locator('.stats-name').innerText();
  await rows.first().getByRole('button').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('h1:visible').first()).toContainText(name);
});

test('tells what the favourites have in common, and filters by it', async () => {
  await favour(stage.core);
  await go('#/stats');
  const likes = page.locator('.stats-section', { has: page.locator('#stats-likes') });
  await expect(likes.locator('.stats-voices li')).toHaveCount(3, { timeout: 20_000 });
  const theme = likes.locator('.stats-shares').first().getByRole('button').first();
  await expect(theme).toHaveAccessibleName(/\d+% of your favourites, \d+% of all$/);
  const name = await theme.locator('.stats-label').innerText();
  await theme.click();
  await expect(page.getByRole('button', { name: `Remove ${name} filter` })).toBeVisible();
  await expect(showWorks()).not.toHaveText('Show 39 works');
  await page.getByRole('button', { name: `Remove ${name} filter` }).click();
  const voice = likes.locator('.stats-voices button').first();
  const who = await voice.locator('strong').innerText();
  await voice.click();
  await expect(page.locator('h1:visible').first()).toContainText(who);
});

test('keeps the erotic statistics closed in safe mode until they are asked for', async () => {
  test.setTimeout(90_000);
  await page.addInitScript(() => localStorage.setItem('galroon.safe', 'true'));
  await go('#/stats');
  const kinks = page.locator('.stats-section', { has: page.locator('#stats-kinks') });
  const show = kinks.getByRole('button', { name: 'Show', exact: true });
  await expect(show).toBeVisible({ timeout: 20_000 });
  await expect(kinks.locator('.stats-shares, .stats-groups')).toHaveCount(0);
  await show.click();
  await expect(kinks.locator('.stats-shares li').first()).toBeVisible();
  await expect(kinks.locator('.stats-groups h4').first()).toBeVisible({ timeout: 60_000 });
});

test('makes a tag, gives it works, renames and deletes it', async () => {
  await go('#/library');
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.getByRole('button', { name: 'Your tags' }).click();
  await page.keyboard.type('With mum');
  await page.keyboard.press('Enter');
  await expect(sheet().getByRole('heading', { name: 'With mum' })).toBeVisible();
  await sheet().locator('.pick-row').nth(0).click();
  await sheet().locator('.pick-row').nth(1).click();
  await sheet().getByRole('button', { name: 'Add to 2 works' }).click();
  await expect(sheet().getByRole('radio', { name: 'Has this tag 2' })).toBeVisible();
  await sheet().getByRole('button', { name: 'All tags' }).click();
  const menu = (name: string) => sheet().getByRole('button', { name: `More for ${name}` });
  await menu('With mum').click();
  await sheet().getByRole('button', { name: 'Rename' }).click();
  await sheet().getByRole('textbox').fill('With family');
  await sheet().getByRole('button', { name: 'Save' }).click();
  await menu('With family').click();
  await sheet().getByRole('button', { name: 'Delete tag' }).click();
  await expect(sheet()).toContainText('2');
  await sheet().getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(sheet().getByText('Deleted tags (1)')).toBeVisible();
  const tags = await stage.core.api<Saved[]>('/custom-tags');
  expect(tags.map(tag => tag.name)).not.toContain('With family');
});
