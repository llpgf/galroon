// Dates, several works at once, folders, pictures and export of lists, against a real Core.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { deflateSync, crc32 } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { ORIGIN, connect, setStage, type Stage } from './stage.ts';

let stage: Stage, page: Page, errors: string[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'lists-manage');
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
type Entry = { id: string; title: string; notes: string; work_key: string };
type Shelf = {
  lists: {
    id: string;
    name: string;
    modified: number | null;
    folder_id: string | null;
    cover: string | null;
  }[];
  folders: { id: string; name: string }[];
};
const shelf = () => stage.core.api<Shelf>('/list-shelf');
const named = async (name: string) => (await shelf()).lists.find(list => list.name === name)!;
const contents = async (id: string) => (await stage.core.api<{ entries: Entry[] }>(`/lists/${id}`)).entries;
const titles = async (id: string) => (await contents(id)).map(entry => entry.title);
const go = async (hash: string) => {
  await page.goto(`${ORIGIN}/${hash}`);
  await page.getByRole('navigation').first().waitFor();
};
const sheet = () => page.locator('dialog.sheet[open]');
const toast = () => page.locator('.toasts');
const rows = () => page.locator('.list-row');
const bar = () => page.locator('.list-picked');
const side = () => page.locator('.side-lists');
const tile = (name: string) => page.locator('.list-tiles > li').filter({ hasText: name });
/** A hand-made list with the first works of the collection, or with the ones given. */
const makeList = async (name: string, works: number | Entry[], from = 0) => {
  const id = randomUUID();
  const edit = (revision: number, change: object) =>
    stage.core.api(`/lists/${id}`, { request_id: randomUUID(), revision, edit: change });
  await edit(0, { action: 'create', name });
  if (typeof works === 'number') {
    const all = await stage.core.api<{ id: string; title: string }[]>('/works');
    await edit(1, {
      action: 'add',
      members: all
        .slice(from, from + works)
        .map(work => ({ work_key: 'local:' + work.id, title: work.title })),
    });
  } else await edit(1, { action: 'add', members: works.map(({ work_key, title }) => ({ work_key, title })) });
  return id;
};
const annotate = async (id: string, index: number, notes: string) => {
  const list = await stage.core.api<{ revision: number; entries: Entry[] }>(`/lists/${id}`);
  await stage.core.api(`/lists/${id}`, {
    request_id: randomUUID(),
    revision: list.revision,
    edit: { action: 'annotate', entry_id: list.entries[index].id, notes, preferred_release_id: null },
  });
};
/** A plain picture of one colour. */
const png = () => {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]),
      size = Buffer.alloc(4),
      sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.from([0, 0, 0, 50, 0, 0, 0, 70, 8, 2, 0, 0, 0]);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(150, Buffer.from([210, 60, 90]))]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array(70).fill(line)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

test('removes several works at once, chosen with the mouse and Shift', async () => {
  const id = await makeList('Remove some', 6);
  const before = await titles(id);
  await go(`#/lists/${id}`);
  const top = async () => (await rows().first().boundingBox())!.y;
  const still = await top();
  await rows().nth(1).click({ button: 'right' });
  await expect(bar()).toContainText('1 work');
  expect(Math.abs((await top()) - still)).toBeLessThan(1);
  await rows()
    .nth(3)
    .click({ modifiers: ['Shift'] });
  await expect(bar()).toContainText('3 works');
  await rows().nth(2).click();
  await expect(bar()).toContainText('2 works');
  await expect(page).toHaveURL(new RegExp(`#/lists/${id}$`));
  await bar().getByRole('button', { name: 'Remove from list' }).click();
  await expect(bar().locator('.menu-form')).toContainText('Remove these 2 works');
  await bar().locator('.menu-form').getByRole('button', { name: 'Remove' }).click();
  await expect(toast()).toContainText('Removed 2 works');
  await expect(rows()).toHaveCount(4);
  await expect(bar()).toBeHidden();
  expect(await titles(id)).toEqual(before.filter((_, index) => index !== 1 && index !== 3));
});

test('keeps the works in place while the covers above them are still coming', async () => {
  const id = await makeList('Slow covers', 4);
  let release = () => {};
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route('**/api/works/lookup*', async route => {
    await held;
    await route.fallback();
  });
  await go(`#/lists/${id}`);
  await rows().nth(3).waitFor();
  const top = async () => (await rows().first().boundingBox())!.y;
  const before = await top();
  await expect(page.locator('.list-head img.cover-art')).toHaveCount(0);
  release();
  await expect(page.locator('.list-head .list-mosaic .cover-frame').first()).toBeVisible();
  expect(Math.abs((await top()) - before)).toBeLessThan(1);
});

test('chooses with the keyboard alone and gives the focus back', async () => {
  const id = await makeList('Keys', 3);
  await go(`#/lists/${id}`);
  await page.getByRole('button', { name: 'Select works' }).focus();
  await page.keyboard.press('Enter');
  await expect(bar()).toBeFocused();
  await expect(bar().getByRole('button', { name: 'Copy to list' })).toBeDisabled();
  const mark = rows().first().getByRole('checkbox');
  await mark.focus();
  await page.keyboard.press('Space');
  await expect(mark).toBeChecked();
  await rows().nth(2).getByRole('checkbox').focus();
  await page.keyboard.press('Shift+X');
  await expect(bar()).toContainText('3 works');
  await bar().getByRole('button', { name: 'Stop selecting' }).focus();
  await page.keyboard.press('Escape');
  await expect(bar()).toBeHidden();
  await expect(page.getByRole('button', { name: 'Select works' })).toBeFocused();
  await rows().first().locator('.list-row-title button').focus();
  await page.keyboard.press('x');
  await expect(bar()).toContainText('1 work');
});

test('moves works to another list, and what has a note there stays', async () => {
  const from = await makeList('Move from', 4),
    [first, second] = await contents(from);
  const to = await makeList('Move to', [first, second]);
  await annotate(from, 0, 'Only here');
  await go(`#/lists/${from}`);
  await page.getByRole('button', { name: 'Select works' }).click();
  await bar().getByRole('button', { name: 'Select all 4' }).click();
  await bar().getByRole('button', { name: 'Move to list' }).click();
  await expect(sheet().locator('.pick-row', { hasText: 'Move from' })).toHaveCount(0);
  await sheet().locator('.pick-row', { hasText: 'Move to' }).click();
  await sheet().getByRole('button', { name: 'Move 4 works' }).click();
  await expect(toast()).toContainText('Moved 2 works to “Move to”');
  await expect(toast()).toContainText('1 stayed because it has a note');
  await expect(rows()).toHaveCount(1);
  expect(await titles(from)).toEqual([first.title]);
  expect((await titles(to)).length).toBe(4);
});

test('copies works with their notes to a list made on the way', async () => {
  const from = await makeList('Copy from', 3);
  await annotate(from, 1, 'Comes along');
  await page.addInitScript(() => localStorage.setItem('galroon.listView', 'covers'));
  await go(`#/lists/${from}`);
  const cards = page.locator('.list-entry');
  await cards.nth(1).click({ button: 'right' });
  await cards.nth(2).click();
  await expect(bar()).toContainText('2 works');
  await expect(cards.nth(2).getByRole('checkbox')).toBeChecked();
  await bar().getByRole('button', { name: 'Copy to list' }).click();
  await sheet().getByRole('searchbox').fill('Copied over');
  await sheet().getByRole('button', { name: 'Copy 2 works' }).click();
  await expect(toast()).toContainText('Added 2 works to “Copied over”');
  const made = await contents((await named('Copied over')).id);
  expect(made.map(entry => entry.notes)).toEqual(['Comes along', '']);
  expect(await contents(from)).toHaveLength(3);
});

test('reads the rest of a long list before choosing all of it', async () => {
  const id = randomUUID();
  const edit = (revision: number, change: object) =>
    stage.core.api(`/lists/${id}`, { request_id: randomUUID(), revision, edit: change });
  await edit(0, { action: 'create', name: 'Long' });
  await edit(1, {
    action: 'add',
    members: Array.from({ length: 120 }, (_, n) => ({ work_key: `vndb:v${90000 + n}`, title: 'Work ' + n })),
  });
  await go(`#/lists/${id}`);
  await expect(rows()).toHaveCount(50);
  await page.getByRole('button', { name: 'Select works' }).click();
  await bar().getByRole('button', { name: 'Select all 120' }).click();
  await expect(bar()).toContainText('120 works');
  await rows().first().click();
  await bar().getByRole('button', { name: 'Remove from list' }).click();
  await bar().locator('.menu-form').getByRole('button', { name: 'Remove' }).click();
  await expect(rows()).toHaveCount(1);
  expect(await titles(id)).toEqual(['Work 0']);
});

test('puts works found by a smart list on a list', async () => {
  const smart = (await stage.core.api<{ lists: { id: string }[] }>('/smart-lists')).lists[0];
  await go(`#/lists/smart/${smart.id}`);
  await rows().first().click({ button: 'right' });
  await expect(bar().getByRole('button', { name: /Move|Remove/ })).toHaveCount(0);
  await bar().getByRole('button', { name: 'Add to list' }).click();
  await sheet().getByRole('searchbox').fill('From rules');
  await sheet().getByRole('button', { name: 'Create and add' }).click();
  await expect(toast()).toContainText('Added 1 work');
  expect(await contents((await named('From rules')).id)).toHaveLength(1);
});

test('keeps lists in folders, shuts a folder and deletes it without losing them', async () => {
  await makeList('Filed', 2);
  await makeList('Loose', 1);
  await go('#/lists');
  await tile('Filed').hover();
  await tile('Filed')
    .getByRole('button', { name: 'More actions' })
    .or(tile('Filed').locator('.list-tile-menu > button'))
    .first()
    .click();
  await page.getByRole('button', { name: 'Put in folder' }).click();
  await page.getByRole('button', { name: 'New folder…' }).click();
  await sheet().getByRole('textbox', { name: 'Folder name' }).fill('Summer');
  await sheet().getByRole('button', { name: 'Create folder' }).click();
  const folder = page.getByRole('main').getByRole('region', { name: 'Summer' });
  await expect(folder.locator('.list-tile')).toHaveCount(1);
  await expect(folder).toContainText('Filed');
  const row = side().getByRole('button', { name: 'Summer' });
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(side().getByRole('button', { name: 'Filed' })).toBeVisible();
  await row.click();
  await expect(side().getByRole('button', { name: 'Filed' })).toBeHidden();
  await page.reload();
  await expect(side().getByRole('button', { name: 'Summer' })).toHaveAttribute('aria-expanded', 'false');
  await expect(side().getByRole('button', { name: 'Loose' })).toBeVisible();
  await folder.locator('header button').click();
  await page.getByRole('button', { name: 'Rename folder' }).click();
  await sheet().getByRole('textbox', { name: 'Folder name' }).fill('Winter');
  await sheet().getByRole('button', { name: 'Save' }).click();
  const winter = page.getByRole('main').getByRole('region', { name: 'Winter' });
  await expect(winter).toContainText('Filed');
  await winter.locator('header button').click();
  await page.getByRole('button', { name: 'Delete folder' }).click();
  await expect(winter.locator('.menu-form')).toContainText('The 1 list in it stays');
  await winter.locator('.menu-form').getByRole('button', { name: 'Delete folder' }).click();
  await expect(winter).toHaveCount(0);
  await expect(tile('Filed')).toBeVisible();
  expect((await shelf()).folders).toEqual([]);
  expect((await named('Filed')).folder_id).toBeNull();
});

test('gives a list a picture of a work, an uploaded one, and its own covers back', async () => {
  const id = await makeList('Pictured', 5);
  await go(`#/lists/${id}`);
  const menu = async () => {
    await page.locator('.list-actions').getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: 'Change cover' }).click();
  };
  const mosaic = page.locator('.list-head .list-mosaic');
  await expect(mosaic).toHaveAttribute('data-count', '4');
  await menu();
  const choice = sheet().locator('.cover-choice li button').nth(1),
    title = await choice.getAttribute('aria-label');
  await choice.click();
  await expect(mosaic).toHaveAttribute('data-count', '1');
  const pictured = (await contents(id)).find(entry => entry.title === title)!;
  expect((await named('Pictured')).cover).toBe(pictured.work_key);
  await menu();
  await expect(sheet().locator('.cover-choice [aria-pressed="true"]')).toHaveCount(1);
  await sheet()
    .locator('input[type="file"]')
    .setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('no') });
  await expect(sheet().getByRole('alert')).toContainText('PNG, JPEG or WebP');
  await sheet()
    .locator('input[type="file"]')
    .setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png() });
  await expect(sheet()).toBeHidden();
  await expect(mosaic.locator('img.cover-art')).toBeVisible();
  expect((await named('Pictured')).cover).toMatch(/^local:\/\/artwork\//);
  await go('#/lists');
  await expect(tile('Pictured').locator('img.cover-art')).toHaveCount(1);
  await go(`#/lists/${id}`);
  await menu();
  await sheet().getByRole('button', { name: 'Use default cover' }).click();
  await expect(mosaic).toHaveAttribute('data-count', '4');
  expect((await named('Pictured')).cover).toBeNull();
});

test('sorts by the day a list was changed, and pinning does not count', async () => {
  const id = await makeList('Dated', 2);
  const { modified } = await named('Dated');
  expect(modified).toBeGreaterThan(Date.now() / 1000 - 60);
  await go('#/lists');
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Sort by/ })
    .click();
  await page.getByRole('button', { name: 'Date changed' }).click();
  await expect(tile('Dated')).toContainText('Changed this minute');
  const { revision, name, description } = (await stage.core.api(`/lists/${id}`)) as {
    revision: number;
    name: string;
    description: string;
  };
  await stage.core.api(`/lists/${id}`, {
    request_id: randomUUID(),
    revision,
    edit: { action: 'update', name, description, pinned: true },
  });
  expect((await named('Dated')).modified).toBe(modified);
});

test('exports a whole list as a table a spreadsheet can open', async () => {
  const id = await makeList('Table: 1/2', 3);
  await annotate(id, 0, '=SUM(A1), "quoted"');
  await go(`#/lists/${id}`);
  await page.locator('.list-actions').getByRole('button', { name: 'More' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export as CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Table 1 2.csv');
  const text = await readFile(await download.path(), 'utf8');
  expect(text.charCodeAt(0)).toBe(0xfeff);
  const lines = text.slice(1).trimEnd().split('\r\n');
  expect(lines).toHaveLength(4);
  expect(lines[0]).toMatch(/^Place,Work,Original title,Status,/);
  expect(lines[1]).toContain(`"'=SUM(A1), ""quoted"""`);
  await expect(toast()).toContainText('Exported “Table 1 2.csv”');
});

test('shows a read-only session how lists are arranged, and lets it change nothing', async () => {
  const id = await makeList('Only looking', 2);
  const folder = randomUUID();
  await stage.core.api(`/list-folders/${folder}`, { action: 'save', name: 'Seen by all' });
  await stage.core.api(`/list-shelf/${id}`, { action: 'file', smart: false, folder_id: folder });
  await page.route('**/api/access/me*', route =>
    route.fulfill({ json: { id: 'viewer', name: 'Viewer', role: 'web', can_write: false } }),
  );
  const refused: string[] = [];
  page.on('request', request => {
    const { pathname, search } = new URL(request.url());
    // Core refuses these to such a session, which would look like an older Core.
    if (pathname.endsWith('/list-shelf') && search.includes('include_deleted=true')) refused.push(search);
  });
  await go('#/lists');
  const group = page.locator('.list-folder').filter({ hasText: 'Seen by all' });
  await expect(group.locator('.list-tiles > li')).toHaveCount(1);
  await expect(group.getByRole('button', { name: 'More' })).toHaveCount(0);
  await expect(page.locator('.list-tile-menu')).toHaveCount(0);
  await expect(side()).toContainText('Seen by all');
  await go(`#/lists/${id}`);
  await expect(rows()).toHaveCount(2);
  await rows().first().click({ button: 'right' });
  await expect(bar()).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Select works' })).toHaveCount(0);
  await page.locator('.list-actions').getByRole('button', { name: 'More' }).click();
  await expect(page.locator('.list-actions .menu-item')).toHaveText(['Export as CSV']);
  expect(refused).toEqual([]);
});

test('works with a Core from before folders, without offering what it lacks', async () => {
  const id = await makeList('Older', 2);
  await page.route('**/api/list-shelf*', route => route.fulfill({ status: 404, body: '' }));
  await go('#/lists');
  await expect(tile('Older')).toContainText('2 works');
  const smart = page.locator('.list-tile', { has: page.locator('.smart-mark') }).first();
  await expect(smart).toContainText(/\d+ works?/);
  await tile('Older').hover();
  await tile('Older').locator('.list-tile-menu > button').click();
  await expect(
    page
      .getByRole('button', { name: 'Duplicate list' })
      .or(page.getByRole('button', { name: /Copy/ }))
      .first(),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Put in folder' })).toHaveCount(0);
  await go(`#/lists/${id}`);
  await expect(rows()).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Select works' })).toHaveCount(0);
});

test('a list made from a work stands in the sidebar as soon as the work is on it', async () => {
  await go('#/library');
  await page.locator('.work-grid .work-card-open').first().click();
  await page.locator('.work-actions').getByRole('button', { name: 'Add to list' }).click();
  await sheet().getByRole('searchbox').fill('Straight away');
  // Whatever else would tell the page that something changed is kept from it.
  await page.route('**/api/changes*', route => route.abort());
  await page.keyboard.press('Enter');
  await expect(toast()).toContainText('Straight away');
  await expect(side()).toContainText('Straight away', { timeout: 700 });
});

test('keeps the same works across collection pages, statistics, smart lists and CSV', async () => {
  const core = stage.core;
  const works = [];
  for (let n = 0; n < 65; n++) {
    const title = 'Tides ' + n;
    const { id } = await core.api<{ id: string }>('/works', { title, original_title: title });
    works.push({ id, title });
  }
  const ids = works.map(work => work.id).sort();
  await core.api('/custom-tags', { name: 'Tides', work_ids: ids });
  const tags = await core.api<{ id: string; name: string }[]>('/custom-tags');
  const tag = tags.find(tag => tag.name === 'Tides')!.id;
  const query = new URLSearchParams({ query: JSON.stringify({ filters: { tags: ['custom:' + tag] } }) });
  const first = await core.api('/collection?' + query);
  expect(first.items).toHaveLength(60);
  const second = await core.api('/collection?' + query + '&before=' + encodeURIComponent(first.next));
  expect([...first.items, ...second.items].map(work => work.id).sort()).toEqual(ids);
  const stats = await core.api('/statistics?' + query);
  expect(stats.found.count).toBe(ids.length);
  expect(stats.sites.unplayed_all.map((work: { id: string }) => work.id).sort()).toEqual(ids);

  const id = randomUUID(),
    path = '/smart-lists/' + id;
  const predicate = { field: 'personal_tags', mode: 'any', values: [tag] };
  const definition = {
    schema_version: 1,
    scope: 'collection',
    sort: 'title',
    descending: false,
    rule: { kind: 'group', join: 'all', children: [{ kind: 'field', predicate }] },
  };
  await core.api(path, {
    request_id: randomUUID(),
    revision: 0,
    edit: { action: 'save', name: 'Tides', description: '', pinned: false, definition },
  });
  await core.api(path + '/compute', { request_id: randomUUID(), revision: 1 });
  let result = await core.api(path + '/results');
  const keys: string[] = [];
  for (;;) {
    for (const entry of result.entries) keys.push(entry.work_key);
    if (result.next_after == null) break;
    result = await core.api(
      path + '/results?' + new URLSearchParams({ snapshot: result.snapshot, after: result.next_after }),
    );
  }
  expect(keys.sort()).toEqual(ids.map(id => 'local:' + id));
  await go('#/lists/smart/' + id);
  await page.locator('.list-actions').getByRole('button', { name: 'More' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export as CSV' }).click(),
  ]);
  const lines = (await readFile(await download.path(), 'utf8')).trimEnd().split('\r\n').slice(1);
  expect(lines.map(line => line.split(',')[1]).sort()).toEqual(works.map(work => work.title).sort());
});
