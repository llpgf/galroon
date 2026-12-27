// Filtering by tags, saving that as a list, and the pages of the tags, against a real Core.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { Work } from '../../src/core/api.ts';
import { FAVOURITES, ORIGIN, connect, setStage, type Stage } from './stage.ts';

let stage: Stage, page: Page, errors: string[], asked: URL[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'tagpages');
});
test.afterAll(() => stage?.stop());
test.beforeEach(async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 860 },
    reducedMotion: 'reduce',
  });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  errors = [];
  asked = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/collection') asked.push(url);
  });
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
type Tag = { id: string; name: string; revision: number; work_ids: string[] };
type Saved = { id: string; name: string };
const tags = () => stage.core.api<Tag[]>('/custom-tags');
const tagged = async (name: string) => (await tags()).find(tag => tag.name === name)!;
const make = async (name: string, work_ids: string[] = []) => {
  await stage.core.api('/custom-tags', { name, work_ids });
  return tagged(name);
};
const workIds = async (n: number) =>
  (await stage.core.api<Work[]>('/works')).slice(0, n).map(work => work.id);
const sheet = () => page.locator('dialog.sheet[open]');
const covers = () => page.locator('.page:visible .work-grid .work-card');
const shown = () =>
  covers()
    .evaluateAll(cards => cards.map(card => card.getAttribute('data-work-id')!))
    .then(ids => ids.sort());
const filter = () => page.getByRole('button', { name: 'Filter by tag' });
const row = (name: string) => page.locator('.tag-filter-list li').filter({ hasText: name });
const chips = () => page.locator('.filter-chips');
const lastFilters = () => JSON.parse(asked.at(-1)!.searchParams.get('query')!).filters;
const patch = async (path: string, change: (json: any) => void) =>
  page.route(`**/api${path}`, async route => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: stage.core.session.url + url.pathname + url.search });
    const json = await response.json();
    change(json);
    await route.fulfill({ response, json });
  });
const smartResult = async (name: string) => {
  const { lists } = await stage.core.api<{ lists: Saved[] }>('/smart-lists');
  const { id } = lists.find(list => list.name === name)!;
  const { entries } = await stage.core.api<{ entries: { work_key: string }[] }>(`/smart-lists/${id}/results`);
  return entries.map(entry => entry.work_key.slice('local:'.length)).sort();
};

test('takes tags in, leaves one out, asks for all of them, and saves just that as a smart list', async () => {
  const ids = await workIds(4);
  await make('Rain', ids.slice(0, 3));
  await make('Night', ids.slice(1, 4));
  await make('Sad', [ids[2]]);
  await go('#/library');
  await filter().click();
  await row('Rain').getByRole('button').first().click();
  await row('Night').getByRole('button').first().click();
  await expect.poll(shown).toEqual([...ids].sort());
  expect(lastFilters()).not.toHaveProperty('allTags');
  await row('Sad').getByRole('button', { name: 'Exclude Sad' }).click();
  await expect.poll(shown).toEqual([ids[0], ids[1], ids[3]].sort());
  await page.keyboard.press('Escape');
  await expect(filter()).toBeFocused();
  await page.getByRole('radio', { name: 'All of these tags' }).click();
  await expect.poll(shown).toEqual([ids[1]]);
  expect(lastFilters().allTags).toBe(true);
  // A press on the name turns a tag round.
  await chips().getByRole('button', { name: 'Include Sad' }).click();
  await expect.poll(shown).toEqual([ids[2]]);
  await chips().getByRole('button', { name: 'Exclude Sad' }).click();
  await expect.poll(shown).toEqual([ids[1]]);

  await page.getByRole('button', { name: 'Save as smart list' }).click();
  await expect(sheet().getByRole('textbox', { name: 'Name' })).toHaveValue('Rain, Night, not Sad');
  await expect(sheet().getByText('Not carried over')).toHaveCount(0);
  await expect(sheet().locator('.rule-count')).toHaveText('1 work matches');
  await sheet().getByRole('button', { name: 'Create list' }).click();
  await expect(page).toHaveURL(/#\/lists\/smart\//);
  await expect.poll(() => smartResult('Rain, Night, not Sad')).toEqual([ids[1]]);
});

test('a list saved from status, year and favourites finds what the page showed', async () => {
  const all = await stage.core.api<Work[]>('/works');
  const year = all.find(work => work.status === 'completed' && work.released)!.released.slice(0, 4);
  const wanted = all.filter(work => work.status === 'completed' && work.released.startsWith(year));
  await go('#/library');
  await page.getByRole('radio', { name: /^Completed/ }).click();
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page
    .locator('.facet', { has: page.getByRole('heading', { name: 'Year' }) })
    .getByRole('button', { name: year })
    .click();
  await expect.poll(shown).toEqual(wanted.map(work => work.id).sort());
  await page.getByRole('button', { name: 'Save as smart list' }).click();
  await expect(sheet().locator('.rule-count')).toContainText(`${wanted.length} work`);
});

test('says which conditions a list can not take, and offers none when nothing is left', async () => {
  await go('#/library');
  await page.getByRole('button', { name: /^Filters/ }).click();
  const studio = page.locator('.facet', { has: page.getByRole('heading', { name: 'Studio' }) });
  await studio.getByRole('button').first().click();
  const save = () => page.getByRole('button', { name: 'Save as smart list' });
  await expect(save()).toBeDisabled();
  await page.getByRole('radio', { name: /^Dropped/ }).click();
  await save().click();
  await expect(sheet().locator('.notice')).toContainText('Not carried over: Studio / brand: ');
});

test('makes a tag, fills it, and renames, merges, deletes and restores it on its page', async () => {
  const [first] = await workIds(1);
  await make('Home', [first]);
  await go('#/tags');
  await page.getByRole('button', { name: 'New tag' }).click();
  await page.keyboard.type('With mum');
  await page.keyboard.press('Enter');
  await expect(page.locator('.list-head h1')).toHaveText('With mum');
  await page.getByRole('button', { name: 'Choose works' }).click();
  await sheet().locator('.pick-row').nth(0).click();
  await sheet().locator('.pick-row').nth(1).click();
  await sheet().getByRole('button', { name: 'Add to 2 works' }).click();
  await expect(sheet().getByRole('radio', { name: 'Has this tag 2' })).toBeVisible();
  await sheet().getByRole('button', { name: 'Done' }).click();
  await expect(covers()).toHaveCount(2);

  const menu = (name: string) =>
    page.locator('.list-actions').getByRole('button', { name: 'More for ' + name });
  await menu('With mum').click();
  await page.getByRole('button', { name: 'Rename' }).click();
  await sheet().getByRole('textbox').fill('With family');
  await page.keyboard.press('Enter');
  await expect(page.locator('.list-head h1')).toHaveText('With family');

  await menu('With family').click();
  await page.getByRole('button', { name: 'Delete tag' }).click();
  await sheet().getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page).toHaveURL(/#\/tags$/);
  expect(await tagged('With family')).toBeUndefined();
  await page.locator('.toast', { hasText: 'Deleted' }).getByRole('button', { name: 'Undo' }).click();
  const tile = page.locator('.tag-tile', { hasText: 'With family' });
  await expect(tile).toContainText('2 works');
  await expect(tile.locator('.cover-frame')).toHaveCount(2);

  await tile.locator('.list-tile').click();
  await menu('With family').click();
  await page.getByRole('button', { name: 'Merge into another tag…' }).click();
  await sheet().getByRole('combobox').selectOption({ label: 'Home' });
  await sheet().getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(page.locator('.list-head h1')).toHaveText('Home');
  expect(await tagged('With family')).toBeUndefined();
  expect((await tagged('Home')).work_ids).toContain(first);
  await go('#/tags');
  await page.getByRole('button', { name: /^Deleted tags/ }).click();
  await sheet().locator('li', { hasText: 'With family' }).getByRole('button', { name: 'Restore' }).click();
  await expect(tile).toBeVisible();
});

test('finds and sorts tags, and keeps the order for the next visit', async () => {
  const ids = await workIds(6);
  await make('zz One', ids.slice(0, 1));
  await make('zz Six', ids);
  await go('#/tags');
  await page.getByRole('searchbox', { name: 'Find a tag' }).fill('ZZ');
  const names = () => page.locator('.tag-tile strong').allTextContents();
  await expect.poll(names).toEqual(['zz One', 'zz Six']);
  await page.getByRole('combobox', { name: 'Sort tags' }).selectOption('works');
  await expect.poll(names).toEqual(['zz Six', 'zz One']);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Sort tags' })).toHaveValue('works');
});

test('puts a whole tag into a list as it is now, or into one that keeps up', async () => {
  const ids = await workIds(5);
  const { id } = await make('Shelf', ids.slice(0, 3));
  await go('#/tags/' + id);
  await expect(covers()).toHaveCount(3);
  const toList = () => page.locator('.tag-to-list').getByRole('button', { name: 'Add to list' }).first();
  await toList().click();
  await page.getByRole('button', { name: /^Manual list/ }).click();
  await sheet().getByRole('searchbox').fill('Shelf now');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText('Shelf now');
  await toList().click();
  await page.getByRole('button', { name: /^Smart list/ }).click();
  await sheet().getByRole('textbox', { name: 'Name' }).fill('Shelf always');
  await expect(sheet().locator('.rule-count')).toHaveText('3 works match');
  await sheet().getByRole('button', { name: 'Create list' }).click();
  await expect(page.locator('.list-row')).toHaveCount(3);
  // One more work gets the tag: the one list stays, the other knows it has to follow. Core does that by itself,
  // but only once no task runs, and the demo always has one; so it is asked to.
  await stage.core.api('/custom-tags/batch', { request_id: randomUUID(), work_ids: [ids[3]], add: [id] });
  const { lists: smart } = await stage.core.api<{ lists: (Saved & { revision: number })[] }>('/smart-lists');
  const always = smart.find(list => list.name === 'Shelf always')!;
  const jobs = await stage.core.api<{ state: string }[]>('/jobs');
  expect(jobs.some(job => ['queued', 'running', 'pausing', 'cancelling'].includes(job.state))).toBe(true);
  const saved = await stage.core.api<{ update_pending: boolean }>(`/smart-lists/${always.id}/results`);
  expect(saved.update_pending).toBe(true);
  await stage.core.api(`/smart-lists/${always.id}/compute`, {
    revision: always.revision,
    request_id: randomUUID(),
  });
  expect(await smartResult('Shelf always')).toEqual(ids.slice(0, 4).sort());
  const { lists } = await stage.core.api<{ lists: Saved[] }>('/lists');
  const { entries } = await stage.core.api<{ entries: { work_key: string }[] }>(
    '/lists/' + lists.find(list => list.name === 'Shelf now')!.id,
  );
  expect(entries.map(entry => entry.work_key).sort()).toEqual(
    ids
      .slice(0, 3)
      .map(work => 'local:' + work)
      .sort(),
  );
});

test('shows the people of a tag apart, keeps them out of lists, and leads there from a work', async () => {
  const [work] = await workIds(1);
  const { id, revision } = await make('Voices', [work]);
  await stage.core.api('/entity-tags/' + FAVOURITES.people[0], {
    tag_id: id,
    revision,
    assigned: true,
    request_id: randomUUID(),
  });
  await go('#/library/work/' + work);
  await page.locator('.work-info .entity-tags').getByRole('button', { name: 'Voices' }).click();
  await expect(page).toHaveURL(new RegExp('#/tags/' + id));
  await expect(page.locator('.list-facts')).toContainText('1 person');
  await expect(page.locator('.tag-people .favourite-tile')).toHaveCount(1);
  await page.locator('.tag-to-list > .btn').click();
  await expect(page.getByRole('button', { name: /^Manual list/ })).toContainText('The 1 work it has now');
  await page.keyboard.press('Escape');
  await page.locator('.tag-people .favourite-tile').click();
  await expect(page.locator('.profile-head')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.work-info h1')).toBeVisible();
});

test('forgets a tag in the filters that was deleted on its page', async () => {
  const [work] = await workIds(1);
  await make('Brief', [work]);
  await go('#/library');
  await filter().click();
  await row('Brief').getByRole('button').first().click();
  await expect(covers()).toHaveCount(1);
  await page.getByRole('button', { name: 'All your tags' }).click();
  await page.getByRole('button', { name: 'More for Brief' }).click();
  await page.getByRole('button', { name: 'Delete tag' }).click();
  await sheet().getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.tag-tile', { hasText: 'Brief' })).toHaveCount(0);
  await page.getByRole('navigation').first().getByRole('button', { name: 'Collection' }).click();
  await expect(chips()).toHaveCount(0);
  await expect.poll(() => covers().count()).toBeGreaterThan(10);
  // Its own address says what became of it.
  await go('#/tags/nothing-here');
  await expect(page.getByText('This tag no longer exists')).toBeVisible();
});

test('works with a Core that knows neither, and only shows things to a reader', async () => {
  const ids = await workIds(3);
  const { id } = await make('Old one', ids.slice(0, 2));
  await make('Old two', ids.slice(1));
  await patch('/context', value => {
    delete value.capabilities.tag_match_all;
    delete value.capabilities.tag_pages;
  });
  await patch('/custom-tags?*', value => value.forEach((tag: any) => delete tag.cover_keys));
  let entities = 0;
  page.on('request', request => (entities += Number(request.url().endsWith('/entities'))));
  await go('#/library');
  await filter().click();
  await row('Old one').getByRole('button').first().click();
  await row('Old two').getByRole('button').first().click();
  await expect.poll(shown).toEqual([...ids].sort());
  await expect(page.getByRole('radio', { name: 'All of these tags' })).toHaveCount(0);
  expect(asked.every(url => !url.search.includes('allTags'))).toBe(true);
  await go('#/tags/' + id);
  await expect(covers()).toHaveCount(2);
  await expect(page.locator('.list-actions').getByRole('button', { name: 'More for Old one' })).toBeVisible();
  expect(entities).toBe(0);

  await patch('/access/me', value => {
    value.role = 'web';
    value.can_write = false;
  });
  const lists: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/custom-tags?')) lists.push(request.url());
  });
  await page.reload();
  await expect(covers()).toHaveCount(2);
  await expect(page.locator('.list-actions').getByRole('button')).toHaveCount(0);
  await go('#/tags');
  await expect(page.locator('.tag-tile', { hasText: 'Old one' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New tag' })).toHaveCount(0);
  await expect(page.locator('.tag-menu')).toHaveCount(0);
  expect(lists.every(url => url.includes('include_deleted=false'))).toBe(true);
});

test('filters, turns a tag round and manages it with the keyboard alone', async () => {
  const ids = await workIds(3);
  const { id } = await make('Keys', ids.slice(0, 2));
  await make('Locks', ids.slice(1, 3));
  const press = (key: string) => page.keyboard.press(key);
  await go('#/library');
  await expect(covers().first()).toBeVisible();
  await filter().focus();
  await press('Enter');
  await expect(page.getByRole('searchbox', { name: 'Find a tag' })).toBeFocused();
  await page.keyboard.type('Keys');
  await press('Tab');
  await press('Space');
  await expect.poll(shown).toEqual(ids.slice(0, 2).sort());
  // Next to the name stands its minus.
  await press('Tab');
  await press('Space');
  await expect(row('Keys')).toHaveAttribute('data-state', 'out');
  await press('Shift+Tab');
  await press('Space');
  await expect(row('Keys')).toHaveAttribute('data-state', 'in');
  await press('Shift+Tab');
  await page.getByRole('searchbox', { name: 'Find a tag' }).selectText();
  await page.keyboard.type('Locks');
  await press('Tab');
  await press('Enter');
  await press('Escape');
  await expect(page.locator('.tag-filter-list')).toHaveCount(0);
  await expect(filter()).toBeFocused();
  // On to the chips: each has its name and its cross, then comes the choice between any and all.
  const reach = async (name: string | RegExp, role: 'button' | 'radio' = 'button') => {
    const target = page.getByRole('main').getByRole(role, { name }).first();
    for (let i = 0; i < 40; i++) {
      if (await target.evaluate(node => node === document.activeElement)) return;
      await press('Tab');
    }
    throw new Error('Not reached: ' + name);
  };
  await expect.poll(shown).toEqual(ids.slice(0, 3).sort());
  await reach('Any of these tags', 'radio');
  await press('ArrowRight');
  await expect(chips().getByRole('radio', { name: 'All of these tags' })).toBeFocused();
  await expect.poll(shown).toEqual([ids[1]]);
  await filter().focus();
  await reach('Exclude Locks');
  await press('Enter');
  await expect.poll(shown).toEqual([ids[0]]);
  await go('#/tags');
  await reach(/^Keys/);
  await press('Enter');
  await expect(page).toHaveURL(new RegExp('#/tags/' + id));
  await expect(covers()).toHaveCount(2);
  await reach('More for Keys');
  await press('Enter');
  await expect(page.getByRole('button', { name: 'Rename' })).toBeFocused();
  await press('Enter');
  await expect(sheet().getByRole('textbox')).toBeFocused();
  await press('Escape');
  await expect(sheet()).toHaveCount(0);
});
