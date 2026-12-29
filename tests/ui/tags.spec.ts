// Choosing several works and tagging them, against a real Core.
import { expect, test, type Browser, type Page } from '@playwright/test';
import type { Work } from '../../src/core/api.ts';
import { ORIGIN, connect, setStage, type Stage } from './stage.ts';

let stage: Stage, page: Page, errors: string[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'tags');
});
test.afterAll(() => stage?.stop());
const open = async (browser: Browser, options: object = {}) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 860 },
    reducedMotion: 'reduce',
    ...options,
  });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await connect(page, stage.core, 'en');
};
test.beforeEach(({ browser }) => open(browser));
test.afterEach(async () => {
  expect(errors).toEqual([]);
  await page.context().close();
});
const go = async (hash: string) => {
  await page.goto(`${ORIGIN}/${hash}`);
  await page.getByRole('navigation').first().waitFor();
};
const card = (n: number) => page.locator('.work-grid .work-card').nth(n);
const cover = (n: number) => card(n).locator('.work-card-open');
const idOf = async (n: number) => (await card(n).getAttribute('data-work-id'))!;
const bar = () => page.getByRole('toolbar', { name: 'Select works' });
const sheet = () => page.locator('dialog.sheet[open]');
const box = (name: string) => sheet().getByRole('checkbox', { name: new RegExp('^' + name) });
const field = () => sheet().getByRole('searchbox', { name: 'Find or name a new tag' });
const saveTags = () => sheet().getByRole('button', { name: 'Save' }).click();
type Tag = { id: string; name: string; work_ids: string[] };
/** Every tag with its works, as Core has them. */
const tagged = async () =>
  Object.fromEntries(
    (await stage.core.api<Tag[]>('/custom-tags')).map(tag => [tag.name, [...tag.work_ids].sort()]),
  );
const make = (name: string, work_ids: string[] = []) => stage.core.api('/custom-tags', { name, work_ids });
const chosen = () => page.locator('.work-card[data-selected]');

test('gives several works a status and a heart at once, and takes both back', async () => {
  await go('#/library');
  const ids = [await idOf(0), await idOf(1), await idOf(2)];
  const now = async () => {
    const works = await stage.core.api<{ id: string; status: string; favorite: boolean }[]>('/works');
    return ids
      .map(id => works.find(work => work.id === id)!)
      .map(({ status, favorite }) => [status, favorite]);
  };
  const before = await now();
  await cover(0).click({ button: 'right' });
  await cover(1).click();
  await cover(2).click();
  await page.keyboard.press('s');
  await expect(bar().getByRole('button', { name: 'On hold' })).toBeVisible();
  await bar().getByRole('button', { name: 'On hold' }).click();
  await expect(page.locator('.toast').last()).toContainText('now On hold');
  expect((await now()).map(([status]) => status)).toEqual(['on_hold', 'on_hold', 'on_hold']);
  await expect(chosen()).toHaveCount(3);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.toast').last()).toContainText('Back to how they were');
  expect(await now()).toEqual(before);

  await bar().getByRole('button', { name: 'Status', exact: true }).click();
  await bar().getByRole('button', { name: 'Add to favourites' }).click();
  await expect(page.locator('.toast').last()).toContainText('added to favourites');
  expect((await now()).map(([, favorite]) => favorite)).toEqual([true, true, true]);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(now).toEqual(before);
});

test('tags three works with two tags in eight clicks, leaves a mixed tag alone, and takes it all back', async () => {
  await go('#/library');
  const ids = [await idOf(0), await idOf(1), await idOf(2)];
  await make('Some', [ids[0]]);
  await make('Cosy');
  // The filter shows the tags of the collection as Core counts them now.
  await page.getByRole('button', { name: /^Filters/ }).click();
  const facet = (name: string) => page.locator('.facet li', { hasText: name });
  const before = await tagged();
  await cover(0).click({ button: 'right' });
  await expect(bar()).toContainText('1 work selected');
  await cover(1).click();
  await cover(2).click();
  await bar().getByRole('button', { name: 'Tags' }).click();
  await expect(box('Some')).toHaveAttribute('aria-checked', 'mixed');
  await expect(box('Some')).toContainText('1 of 3');
  await box('Cosy').click();
  await field().fill('Snowed in');
  await sheet().getByRole('button', { name: 'Create “Snowed in”' }).click();
  await expect(field()).toBeFocused();
  await expect(sheet().getByRole('checkbox', { name: /^Snowed in/ })).toHaveAttribute('aria-checked', 'true');
  await saveTags();
  await expect(sheet()).toHaveCount(0);
  const three = [...ids].sort();
  expect(await tagged()).toEqual({ ...before, Cosy: three, 'Snowed in': three });
  await expect(facet('Snowed in')).toContainText('3');
  await expect(facet('Cosy')).toContainText('3');
  // The choice stays, for a list or another tag.
  await expect(chosen()).toHaveCount(3);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.toast')).toContainText('Tag changes undone');
  expect(await tagged()).toEqual(before);
  await expect(facet('Snowed in')).toHaveCount(0);
});

test('takes a tag some have to all, to none, and back, and says why an undo came too late', async () => {
  await go('#/library');
  const ids = [await idOf(0), await idOf(1)];
  await make('Mixed', [ids[0]]);
  await cover(0).click({ button: 'right' });
  await cover(1).click();
  await bar().getByRole('button', { name: 'Tags' }).click();
  const save = sheet().getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();
  for (const [state, says] of [
    ['true', 'Add to 1 work'],
    ['false', 'Remove from 1 work'],
    ['mixed', '1 of 2'],
  ]) {
    await box('Mixed').click();
    await expect(box('Mixed')).toHaveAttribute('aria-checked', state);
    await expect(box('Mixed')).toContainText(says);
  }
  await expect(save).toBeDisabled();
  await box('Mixed').click();
  await box('Mixed').click();
  await saveTags();
  await expect(page.locator('.toast')).toContainText('Removed “Mixed” from 1 work');
  expect((await tagged()).Mixed).toEqual([]);
  const tag = (await stage.core.api<any[]>('/custom-tags')).find(t => t.name === 'Mixed');
  await stage.core.api(`/custom-tags/${tag.id}`, {
    request_id: 'elsewhere',
    revision: tag.revision,
    action: 'add',
    work_ids: [ids[1]],
  });
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('alert')).toContainText('Undo is unavailable');
  expect((await tagged()).Mixed).toEqual([ids[1]]);
});

test('saves once when the answer is lost and Save is pressed again', async () => {
  await go('#/library');
  const id = await idOf(4);
  await cover(4).click({ button: 'right' });
  await bar().getByRole('button', { name: 'Tags' }).click();
  await field().fill('Lost and found');
  await page.keyboard.press('Enter');
  const sent: string[] = [];
  await page.route('**/api/custom-tags/batch', async route => {
    sent.push(route.request().postDataJSON().request_id);
    if (sent.length > 1) return route.fallback();
    // Core does it, but the answer never arrives.
    await route.fetch({ url: stage.core.session.url + '/api/custom-tags/batch' });
    await route.abort('connectionreset');
  });
  await saveTags();
  await expect(sheet().getByRole('alert')).toBeVisible();
  await expect(box('Lost and found')).toHaveAttribute('aria-checked', 'true');
  // The app looks for Core again first; until then pressing Save only says so.
  await expect(async () => {
    await saveTags();
    await expect(sheet()).toHaveCount(0, { timeout: 1500 });
  }).toPass({ timeout: 20_000 });
  expect(sent).toHaveLength(2);
  expect(sent[0]).toBe(sent[1]);
  expect((await tagged())['Lost and found']).toEqual([id]);
  const batches = (await stage.core.api<any[]>('/custom-tags')).filter(t => t.name === 'Lost and found');
  expect(batches[0].revision).toBe(2);
});

test('chooses a range, keeps the choice through a search, takes all of a filter, and moves nothing', async () => {
  await go('#/library');
  await expect(card(8)).toBeVisible();
  const place = () => cover(5).boundingBox();
  const at = await place();
  await card(1).hover();
  await card(1)
    .getByRole('button', { name: /^Select / })
    .click();
  await cover(5).click({ modifiers: ['Shift'] });
  await expect(chosen()).toHaveCount(5);
  expect(await place()).toEqual(at);
  await page.locator('.page-bar:visible input').fill('Clover');
  await expect(page.locator('.work-grid .work-card-by').first()).toHaveText(/Clover Garden/);
  await expect(bar()).toContainText('5 works selected');
  const all = bar().getByRole('button', { name: /^Select all/ });
  const filtered = Number(/\d+/.exec((await all.textContent())!)![0]);
  const extra = filtered - (await chosen().count());
  await all.click();
  await expect(bar()).toContainText(`${5 + extra} works selected`);
  // Escape in the search field belongs to the field.
  await page.locator('.page-bar:visible input').press('Escape');
  await expect(bar()).toBeVisible();
  await bar().getByRole('button', { name: 'Clear selection' }).click();
  await expect(bar()).toContainText('0 works selected');
  await expect(bar().getByRole('button', { name: 'Tags' })).toBeDisabled();
  await bar().getByRole('button', { name: 'Stop selecting' }).click();
  await expect(bar()).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Filters/ })).toBeEnabled();
});

test('adds the chosen works to a list', async () => {
  await go('#/library');
  await cover(6).click({ button: 'right' });
  await cover(7).click();
  await bar().getByRole('button', { name: 'Add to list' }).click();
  await field().or(sheet().getByRole('searchbox')).fill('From the grid');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText('2 works');
  const { lists } = await stage.core.api<{ lists: { name: string; count: number }[] }>('/lists');
  expect(lists.find(list => list.name === 'From the grid')?.count).toBe(2);
});

test('does all of it from the keyboard and comes back to the same cover', async () => {
  await go('#/library');
  const id = await idOf(3);
  await cover(3).focus();
  await page.keyboard.press('x');
  await expect(chosen()).toHaveCount(1);
  await expect(cover(3)).toBeFocused();
  await cover(9).focus();
  await page.keyboard.press('Shift+X');
  await expect(chosen()).toHaveCount(7);
  await page.keyboard.press('Escape');
  await expect(bar()).toHaveCount(0);
  await expect(cover(9)).toBeFocused();
  // What was chosen before is over: Shift starts afresh.
  await page.keyboard.press('Shift+X');
  await expect(chosen()).toHaveCount(1);
  await page.keyboard.press('Escape');

  await cover(3).focus();
  await page.keyboard.press('x');
  await page.keyboard.press('t');
  await expect(field()).toBeFocused();
  await page.keyboard.type('By hand');
  await page.keyboard.press('Enter');
  await expect(field()).toHaveValue('');
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    if (
      await sheet()
        .getByRole('button', { name: 'Save' })
        .evaluate(e => e === document.activeElement)
    )
      break;
  }
  await page.keyboard.press('Enter');
  await expect(sheet()).toHaveCount(0);
  expect((await tagged())['By hand']).toEqual([id]);
  await expect(cover(3)).toBeFocused();
  await expect(page.locator('.toast')).toContainText('By hand');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.toast')).toContainText('Tag changes undone');
  expect((await tagged())['By hand']).toBeUndefined();
  // Escape closes the sheet first and keeps the choice.
  await bar().getByRole('button', { name: 'Tags' }).click();
  await expect(sheet()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet()).toHaveCount(0);
  await expect(chosen()).toHaveCount(1);

  await page.keyboard.press('Escape');
  await page.locator('.library-bar .popover-anchor button').last().click();
  await page.getByRole('button', { name: 'Select works' }).click();
  await expect(bar()).toBeFocused();
});

test('shows and changes the tags of a work on its page', async () => {
  const work = (await stage.core.api<Work[]>('/works')).find(w => w.title === 'コトリの森の魔女')!;
  await go(`#/library/work/${work.id}`);
  const tags = page.locator('.work-info .entity-tags');
  await tags.getByRole('button', { name: /^(Add|Edit) tags?$/ }).click();
  await field().fill('Forest');
  await page.keyboard.press('Enter');
  await saveTags();
  await expect(tags).toContainText('Forest');
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(tags).not.toContainText('Forest');
  expect((await tagged()).Forest).toBeUndefined();
});

test('explains a name that a deleted tag still holds', async () => {
  const { id } = await stage.core.api<Tag>('/custom-tags', { name: 'Buried', work_ids: [] });
  await stage.core.api(`/custom-tags/${id}`, { request_id: 'bury', revision: 1, action: 'delete' });
  await go('#/library');
  await cover(0).click({ button: 'right' });
  await bar().getByRole('button', { name: 'Tags' }).click();
  await field().fill('buried');
  await expect(sheet()).toContainText('A deleted tag is still called “buried”');
  await expect(sheet().getByRole('button', { name: /^Create/ })).toHaveCount(0);
});

test('chooses with a long press, and a tap or a scroll stays what it was', async ({ browser }) => {
  await page.context().close();
  await open(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await go('#/library');
  await cover(0).waitFor();
  const { x, y } = (await cover(0).boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', dy = 0) =>
    touch.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: x + 40, y: y + 60 + dy }],
    });
  await finger('touchStart');
  for (const dy of [-20, -40, -60]) await finger('touchMove', dy);
  await page.waitForTimeout(600);
  await finger('touchEnd');
  await expect(bar()).toHaveCount(0);
  await page.evaluate(() => scrollTo(0, 0));
  await finger('touchStart');
  await page.waitForTimeout(700);
  await finger('touchEnd');
  await expect(chosen()).toHaveCount(1);
  await page.waitForTimeout(400);
  await cover(1).tap();
  await expect(chosen()).toHaveCount(2);
  await bar().getByRole('button', { name: 'Stop selecting' }).tap();
  await cover(1).tap();
  await expect(page.locator('.work-info h1')).toBeVisible();
});

test('offers none of it to a reader, and no tags where Core is too old for them', async () => {
  const change = (path: string, patch: (value: any) => void) =>
    page.route(`**/api${path}`, async route => {
      const response = await route.fetch({ url: stage.core.session.url + '/api' + path });
      const json = await response.json();
      patch(json);
      await route.fulfill({ response, json });
    });
  await change('/context', value => delete value.capabilities.tag_batches);
  const { id } = (await stage.core.api<Work[]>('/works'))[7];
  await make('For readers', [id]);
  await go('#/library');
  await cover(0).click({ button: 'right' });
  await expect(bar().getByRole('button', { name: 'Add to list' })).toBeEnabled();
  await expect(bar().getByRole('button', { name: 'Tags' })).toHaveCount(0);
  await go('#/library/work/' + id);
  await expect(page.locator('.work-info h1')).toBeVisible();
  const edits = page.locator('.entity-tags').getByRole('button', { name: /^(Add|Edit) tags?$/ });
  await expect(edits).toHaveCount(0);

  await change('/access/me', value => {
    value.role = 'web';
    value.can_write = false;
  });
  await page.reload();
  await expect(page.locator('.work-info .entity-tags')).toContainText('For readers');
  await expect(edits).toHaveCount(0);
  await go('#/library');
  await expect(card(0)).toBeVisible();
  await expect(page.locator('.work-card-check')).toHaveCount(0);
  const native = page.evaluate(
    () =>
      new Promise(resolve =>
        window.addEventListener('contextmenu', e => resolve(!e.defaultPrevented), { once: true }),
      ),
  );
  await cover(0).click({ button: 'right' });
  expect(await native).toBe(true);
  await expect(bar()).toHaveCount(0);
});
