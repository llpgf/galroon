// Lists and statistics as people use them, against a real Core.
import { randomUUID } from 'node:crypto';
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
const entries = () => page.locator('.list-row, .list-entry');
const covers = () => page.addInitScript(() => localStorage.setItem('galroon.listView', 'covers'));
const heading = (name: string) =>
  page.locator('.list-columns').getByRole('columnheader', { name: new RegExp('^' + name) });
const shown = () => page.locator('.list-row-title').allInnerTexts();
/** A hand-made list of its own, so a test can change it. */
const makeList = async (name: string, members: { work_key: string; title: string }[]) => {
  const id = randomUUID();
  const edit = (revision: number, change: object) =>
    stage.core.api(`/lists/${id}`, { request_id: randomUUID(), revision, edit: change });
  await edit(0, { action: 'create', name });
  await edit(1, { action: 'add', members });
  return id;
};

test('opens a list, a work from it, and comes back to each', async () => {
  await go('#/lists');
  await page.locator('.list-tile', { hasText: '夏天要玩的' }).click();
  await expect(page.locator('.list-head h1')).toHaveText('夏天要玩的');
  await expect(entries()).toHaveCount(5);
  await entries().nth(2).locator('.list-row-title button').click();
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
  await card.locator('.list-row-title button').click();
  await expect(page.locator('h1:visible').first()).toContainText(outside);
  await expect(entries().first()).toBeHidden();
  await page.getByRole('button', { name: 'Back' }).locator('visible=true').first().click();
  await expect(page.locator('.list-head h1')).toHaveText('等特價');
  await expect(card).toBeVisible();
});

test('puts the covers of a list in order with the keyboard and by dragging', async () => {
  await covers();
  const [a, b, c, d] = await titles('音樂神作');
  await go(`#/lists/${(await saved('音樂神作')).id}`);
  await expect(page.locator('.list-entry .work-card')).toHaveCount(4);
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

test('puts the rows of a list in order with the keyboard and by dragging', async () => {
  const name = '短篇，一個晚上讀完';
  const [a, b, c, d, e] = await titles(name);
  await go(`#/lists/${(await saved(name)).id}`);
  await expect(entries()).toHaveCount(5);
  await entries().first().locator('.list-entry-grip').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(entries().nth(2).locator('.list-entry-grip')).toBeFocused();
  await expect.poll(() => titles(name)).toEqual([b, c, a, d, e]);
  await entries()
    .nth(4)
    .dragTo(entries().first(), { targetPosition: { x: 200, y: 8 } });
  await expect.poll(() => titles(name)).toEqual([e, b, c, a, d]);
  await expect.poll(shown).toEqual([e, b, c, a, d]);
});

test('sorts and searches a list without changing it', async () => {
  const name = '夏天要玩的';
  const own = await titles(name);
  await go(`#/lists/${(await saved(name)).id}`);
  await expect(entries()).toHaveCount(5);
  const years = () => page.locator('.list-row .col-year').allInnerTexts();
  await heading('Year').getByRole('button').click();
  await expect(heading('Year')).toHaveAttribute('aria-sort', 'ascending');
  await expect.poll(years).toEqual(['2019', '2021', '2026', '2026', '2026']);
  await expect(page.locator('.list-entry-grip')).toHaveCount(0);
  await entries()
    .first()
    .getByRole('button', { name: /^More for/ })
    .click();
  await expect(page.getByRole('button', { name: 'Remove from list' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Move to the front' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await heading('Year').getByRole('button').click();
  await expect(heading('Year')).toHaveAttribute('aria-sort', 'descending');
  await heading('Year').getByRole('button').click();
  await expect.poll(shown).toEqual(own);
  await expect(page.locator('.list-entry-grip')).toHaveCount(5);
  const find = page.getByRole('searchbox', { name: 'Find on this list' });
  await find.fill('Koharu');
  await expect(entries()).toHaveCount(3);
  await expect(page.getByText('3 works found')).toBeVisible();
  await find.fill('zzzzzzzz');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(entries()).toHaveCount(5);
  expect(await titles(name)).toEqual(own);
});

for (const view of ['rows', 'covers'])
  test(`moves nothing while ${view} are sorted or searched`, async () => {
    const name = '夏天要玩的';
    const own = await titles(name);
    await page.addInitScript(view => localStorage.setItem('galroon.listView', view), view);
    await go(`#/lists/${(await saved(name)).id}`);
    const kind = page.locator(view === 'rows' ? '.list-row' : '.list-entry');
    await expect(kind).toHaveCount(5);
    const movable = () => kind.and(page.locator('[draggable="true"]'));
    const grips = kind.locator('.list-entry-grip');
    await expect(movable()).toHaveCount(5);
    const bar = page.locator('.list-body .list-toolbar');
    const sortBy = async (now: string, next: string) => {
      await bar.getByRole('button', { name: `Sort by: ${now}` }).click();
      await bar.locator('.popover').getByRole('button', { name: next }).click();
      await page.keyboard.press('Escape');
    };
    await sortBy('List order', 'Year');
    await expect(movable()).toHaveCount(0);
    await expect(grips).toHaveCount(0);
    await kind.nth(4).dragTo(kind.first(), { targetPosition: { x: 12, y: 8 } });
    await sortBy('Year', 'List order');
    await expect(movable()).toHaveCount(5);
    const find = page.getByRole('searchbox', { name: 'Find on this list' });
    await find.fill('Koharu');
    await expect(kind).toHaveCount(3);
    await expect(movable()).toHaveCount(0);
    await expect(grips).toHaveCount(0);
    await kind.nth(2).dragTo(kind.first(), { targetPosition: { x: 12, y: 8 } });
    await find.fill('');
    await expect(grips).toHaveCount(5);
    expect(await titles(name)).toEqual(own);
  });

test('sorts all of a smart list for now and leaves its rules alone', async () => {
  const { id } = await saved('今年想玩的', '/smart-lists');
  const read = () => stage.core.api<{ revision: number; definition: object }>(`/smart-lists/${id}`);
  const before = await read();
  // What Core answers, handed out three at a time, so that this list has more than one page.
  // The page asks for more by itself as soon as there is room for it, so the rest waits until the test lets it go.
  let pages = 0,
    letGo = () => {};
  const rest = new Promise<void>(done => (letGo = done));
  await page.route(/\/smart-lists\/[^/]+\/results/, async route => {
    const url = new URL(route.request().url()),
      after = Number(url.searchParams.get('after') ?? -1);
    url.searchParams.delete('after');
    if (after >= 0) await rest;
    const response = await route.fetch({ url: stage.core.session.url + url.pathname + url.search });
    const all = (await response.json()) as { entries: { position: number }[] };
    const left = all.entries.filter(entry => entry.position > after),
      entries = left.slice(0, 3);
    pages += 1;
    await route.fulfill({
      response,
      json: { ...all, entries, next_after: left.length > 3 ? entries[2].position : null },
    });
  });
  await go(`#/lists/smart/${id}`);
  await expect(entries()).toHaveCount(3);
  await expect(page.locator('.list-progress')).toHaveCount(0);
  const first = pages;
  await heading('Year').getByRole('button').click();
  letGo();
  await expect(entries()).toHaveCount(8);
  expect(pages).toBeGreaterThan(first);
  // Rows below the window are not drawn yet, so this reads what they hold.
  // They take their places once every work behind them is known, a moment after the last row is in.
  const years = () => page.locator('.list-row .col-year').allTextContents();
  await expect.poll(async () => (await years()).every(year => /^\d{4}$/.test(year))).toBe(true);
  const sorted = (await years()).sort();
  await expect.poll(years).toEqual(sorted);
  await expect(page.locator('.list-progress')).toHaveText('0 of 8 completed');
  expect(await read()).toMatchObject({ revision: before.revision, definition: before.definition });
});

test('offers nothing to change in a session that only reads', async () => {
  await page.route(/\/api\/access\/me$/, async route => {
    const response = await route.fetch({ url: stage.core.session.url + '/api/access/me' });
    await route.fulfill({ response, json: { ...(await response.json()), can_write: false } });
  });
  await go('#/lists');
  await expect(page.locator('.list-tile')).not.toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New list' })).toHaveCount(0);
  await expect(page.locator('.list-tile-menu')).toHaveCount(0);
  await page.locator('.list-tile', { hasText: '夏天要玩的' }).click();
  await expect(entries()).toHaveCount(5);
  await expect(page.locator('.list-entry-grip, [draggable="true"]')).toHaveCount(0);
  await expect(page.locator('.list-row .col-status button')).toHaveCount(0);
  await expect(page.locator('.list-body').getByRole('button', { name: /^More for/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add works' })).toHaveCount(0);
  // Looking still works.
  await heading('Year').getByRole('button').click();
  await expect(page.locator('.list-row .col-year').first()).toHaveText('2019');
});

test('reads all of a long list before sorting it', async () => {
  const members = Array.from({ length: 120 }, (_, i) => ({
    work_key: `vndb:v${880001 + i}`,
    title: `Long ${i + 1}`,
  }));
  await go(`#/lists/${await makeList('A long one', members)}`);
  await expect(entries().first()).toContainText('Long 1');
  await heading('Work').getByRole('button').click();
  await heading('Work').getByRole('button').click();
  await expect(entries()).toHaveCount(120);
  await expect(entries().first()).toContainText('Long 120');
  await expect(entries().nth(119)).toContainText('Long 1');
  await page.getByRole('searchbox', { name: 'Find on this list' }).fill('Long 77');
  await expect(entries().first()).toContainText('Long 77');
});

test('chooses columns and keeps them, and turns to covers', async () => {
  await go(`#/lists/${(await saved('夏天要玩的')).id}`);
  await page.getByRole('button', { name: 'Columns' }).click();
  await page.locator('.list-columns-menu').getByRole('button', { name: 'Studio' }).click();
  await expect(heading('Studio')).toHaveCount(0);
  await page.reload();
  await expect(heading('Year')).toBeVisible();
  await expect(heading('Studio')).toHaveCount(0);
  await page.getByRole('button', { name: 'Columns' }).click();
  await page.getByRole('button', { name: 'Back to the default' }).click();
  await expect(heading('Studio')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('radio', { name: 'Covers' }).click();
  await expect(page.locator('.list-entry .work-card')).toHaveCount(5);
});

test('changes a status from its row', async () => {
  const works = await stage.core.api<{ id: string; vndb_id: string; title: string }[]>('/works');
  const work = works.find(w => w.title === '白昼夢ラジオ')!;
  await go(`#/lists/${await makeList('One row', [{ work_key: 'local:' + work.id, title: work.title }])}`);
  await expect(page.locator('.list-progress')).toHaveText('0 of 1 completed');
  await entries().first().locator('.col-status button').click();
  await page.locator('.col-status .popover').getByRole('button', { name: 'Completed' }).click();
  await expect(page.locator('.list-progress')).toHaveText('1 of 1 completed');
});

test('keeps the lists in the sidebar at hand', async () => {
  await go('#/home');
  const side = page.getByRole('region', { name: 'Lists', exact: true });
  const names = () => side.locator('.side-list > span:not(.list-mosaic)').allInnerTexts();
  await side.getByRole('button', { name: '等特價' }).click();
  await expect(page.locator('.list-head h1')).toHaveText('等特價');
  await expect(side.getByRole('button', { name: '等特價' })).toHaveAttribute('aria-current', 'page');
  await side.getByRole('button', { name: 'Sort and view of your lists' }).click();
  await side.getByRole('button', { name: 'Number of works' }).click();
  await side.getByRole('button', { name: 'Thumbnails' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await names())[0]).toContain('夏天要玩的');
  // The smart lists are counted too, each after a request of its own.
  await expect.poll(async () => (await names()).every(name => /\d+ works?$/.test(name))).toBe(true);
  const counts = (await names()).slice(1).map(name => Number(/(\d+) works?$/.exec(name)![1]));
  expect(counts).toEqual([...counts].sort((x, y) => y - x));
  await page.reload();
  await expect(side.locator('.side-list .list-mosaic').first()).toBeVisible();
  await side.getByRole('button', { name: 'New list' }).click();
  await side.getByRole('button', { name: /Manual list/ }).click();
  await expect(sheet().getByRole('textbox', { name: 'List name' })).toBeFocused();
  await page.keyboard.type('From the side');
  await page.keyboard.press('Enter');
  await expect(page.locator('.list-head h1')).toHaveText('From the side');
  await expect(side.getByRole('button', { name: /From the side/ })).toHaveAttribute('aria-current', 'page');
  await side.getByRole('button', { name: 'Lists', exact: true }).click();
  await expect(page).toHaveURL(/#\/lists$/);
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(side).toHaveCount(0);
  await expect(page.getByRole('navigation').getByRole('button', { name: 'Lists' })).toBeVisible();
});

test('keeps lists, settings and titles readable in a small window', async () => {
  await page.setViewportSize({ width: 820, height: 560 });
  await go(`#/lists/${(await saved('等特價')).id}`);
  await expect(entries()).toHaveCount(3);
  const side = page.getByRole('region', { name: 'Lists', exact: true });
  // Pressed for real: whatever covers one of them would take the click.
  await side.getByRole('button', { name: '等特價' }).click({ timeout: 3000 });
  const uncovered = (selector: string) =>
    page.evaluate(selector => {
      const item = document.querySelector(selector)!,
        box = item.getBoundingClientRect();
      const at = (y: number) => document.elementFromPoint(box.left + 20, y);
      return item.contains(at(box.top + 2)) && item.contains(at(box.bottom - 2));
    }, selector);
  await expect.poll(() => uncovered('.side-list[aria-current="page"]')).toBe(true);
  expect(await uncovered('.nav-item[data-view="settings"]')).toBe(true);
  const cut = await page.locator('.list-row-title button').evaluateAll(
    titles =>
      titles.filter(title => {
        const text = document.createRange();
        text.selectNodeContents(title);
        return text.getBoundingClientRect().left < title.getBoundingClientRect().left - 1;
      }).length,
  );
  expect(cut).toBe(0);
  await page.getByRole('navigation').getByRole('button', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/#\/settings/);
});

test('finds, pins, renames, copies and deletes from the overview', async () => {
  const id = await makeList('Overview one', [{ work_key: 'vndb:v880001', title: 'Somewhere' }]);
  await go('#/lists');
  const tile = (name: string) =>
    page.locator('.list-tiles > li').filter({ has: page.getByText(name, { exact: true }) });
  const choose = async (name: string, action: string) => {
    await tile(name).hover();
    await tile(name)
      .getByRole('button', { name: `More for ${name}`, exact: true })
      .click();
    await tile(name).getByRole('button', { name: action }).click();
  };
  const main = page.getByRole('main');
  await main.getByRole('radio', { name: 'Smart' }).click();
  await expect(tile('Overview one')).toHaveCount(0);
  await expect(tile('今年想玩的')).toBeVisible();
  await main.getByRole('radio', { name: 'All' }).click();
  await main.getByRole('searchbox', { name: 'Find a list' }).fill('overview');
  await expect(page.locator('.list-tiles > li')).toHaveCount(1);
  await choose('Overview one', 'Keep at the front');
  await expect(tile('Overview one').getByLabel('Pinned')).toBeVisible();
  await choose('Overview one', 'Edit list');
  await sheet().getByRole('textbox', { name: 'List name' }).fill('Overview two');
  await sheet().getByRole('button', { name: 'Save' }).click();
  await choose('Overview two', 'Duplicate list');
  await sheet().getByRole('button', { name: 'Duplicate list' }).click();
  await expect(page.locator('.list-head h1')).toHaveText('Overview two (copy)');
  await page.locator('.page-bar:visible').getByRole('button', { name: 'Back' }).click();
  await choose('Overview two', 'Delete list');
  await sheet().getByRole('button', { name: 'Delete list' }).click();
  await expect(tile('Overview two')).toHaveCount(0);
  expect((await stage.core.api<{ name: string; deleted: boolean }>(`/lists/${id}`)).deleted).toBe(true);
  // Pinning a smart list keeps its rules.
  await main.getByRole('searchbox', { name: 'Find a list' }).fill('');
  const rules = async () =>
    await stage.core.api<{ pinned: boolean; definition: object }>(
      `/smart-lists/${(await saved('通關又喜歡', '/smart-lists')).id}`,
    );
  const before = await rules();
  await choose('通關又喜歡', 'Keep at the front');
  await expect(tile('通關又喜歡').getByLabel('Pinned')).toBeVisible();
  expect(await rules()).toMatchObject({ pinned: true, definition: before.definition });
});

test('makes a list, adds works, notes one and removes another', async () => {
  await go('#/lists');
  await page.getByRole('main').getByRole('button', { name: 'New list' }).click();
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
  await page.getByRole('main').getByRole('button', { name: 'New list' }).click();
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Smart list/ })
    .click();
  await expect(sheet().getByRole('textbox', { name: 'List name' })).toBeFocused();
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

test('compares every shared work and distinguishes a truncated reply from agreement', async () => {
  const data = await stage.core.api('/statistics');
  const points = Array.from({ length: 2001 }, (_, at) => ({
    id: 'p' + at,
    title: 'Book ' + at,
    original_title: '原名' + at,
    mine: 8,
    vndb: at === 2000 ? 4 : at === 1900 ? 7.99 : at === 1800 ? 7.5 : 8,
    bangumi: at === 2000 ? 8 : null,
  }));
  data.sites.vndb.shared = { count: 2001, mine: 8, theirs: 8 };
  data.sites.bangumi.shared = { count: 1, mine: 8, theirs: 8 };
  data.sites.points = points;
  data.sites.unplayed_all = points.map(({ mine, ...work }) => work);
  await page.route('**/api/statistics?*', route => route.fulfill({ json: data }));
  await go('#/stats');
  const section = page.locator('[aria-labelledby="stats-ratings"]');
  const comparisons = section.locator('.stats-gaps');
  await expect(comparisons.locator('li button').first()).toContainText('Book 2000');
  await comparisons.locator('summary').click();
  await comparisons.getByRole('searchbox').fill('原名1234');
  await expect(comparisons.locator('details li span')).toHaveText('Book 1234');
  await expect(comparisons.locator('details li strong')).toHaveText('0.0');
  await comparisons.getByRole('searchbox').fill('Book 1900');
  await expect(comparisons.locator('details li small')).toHaveText('8.0 / 7.99');
  await expect(comparisons.locator('details li strong')).toHaveText('+0.01');
  const backlog = section.locator('.stats-gems details');
  await backlog.locator('summary').click();
  await backlog.getByRole('searchbox').fill('Book 2000');
  await expect(backlog.locator('li button')).toContainText('4.0');
  await section.getByRole('radio', { name: 'Bangumi' }).click();
  await expect(comparisons.locator('summary')).toContainText('All comparisons · 1');
  await expect(comparisons).toContainText('less than 0.5');
  data.sites.points = points.slice(0, 2000);
  delete data.sites.unplayed_all;
  delete data.taste.options;
  data.sites.vndb_error = 403;
  await page.reload();
  await section.getByRole('radio', { name: 'VNDB' }).click();
  await expect(section).toContainText('VNDB denied the last statistics request (HTTP 403)');
  await expect(comparisons).toContainText('Ratings available for 2000 of 2001');
  await expect(comparisons).not.toContainText('less than 0.5');
  await expect(comparisons.getByRole('heading', { name: 'You rated higher' })).toHaveCount(0);
  await expect(section.locator('.stats-gems details')).toHaveCount(0);
  data.sites.vndb_error = 429;
  await page.reload();
  await expect(section).toContainText('VNDB rate limit reached (HTTP 429)');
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

test('collapses text locally without changing the selected works or their counts', async () => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    localStorage.setItem('galroon.safe', 'false');
    localStorage.setItem('galroon.hideText', 'true');
  });
  const before = await stage.core.api('/statistics');
  await go('#/stats');
  const kinks = page.locator('.stats-section', { has: page.locator('#stats-kinks') });
  const show = kinks.getByRole('button', { name: 'Show', exact: true });
  await expect(show).toBeVisible({ timeout: 20_000 });
  await expect(kinks.locator('.stats-shares, .stats-groups')).toHaveCount(0);
  await show.click();
  await expect(kinks.locator('.stats-shares li').first()).toBeVisible();
  await expect(kinks.locator('.stats-groups h4').first()).toBeVisible({ timeout: 60_000 });
  const after = await stage.core.api('/statistics');
  expect(after.taste.likes.works).toEqual(before.taste.likes.works);
  const workId = (work: { id: string }) => work.id;
  expect(after.sites.unplayed_all.map(workId)).toEqual(before.sites.unplayed_all.map(workId));
  const tagCount = ({ value, count }: { value: string; count: number }) => [value, count];
  expect(after.tags.rows.map(tagCount)).toEqual(before.tags.rows.map(tagCount));
});
