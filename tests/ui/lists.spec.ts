// Lists, statistics and tags as people use them, against a real Core.
import { expect, test, type Page } from '@playwright/test';
import { ORIGIN, connect, setStage, type Stage } from './stage.ts';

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

test('opens the collection filtered from a statistic', async () => {
  await go('#/stats');
  await page
    .locator('.stats-columns')
    .getByRole('button', { name: /^2018:/ })
    .click();
  await expect(page).toHaveURL(/#\/library$/);
  await expect(page.locator('.filter-chips')).toContainText('2018');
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
