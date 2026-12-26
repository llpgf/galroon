// Favourite characters, people and companies: marked on their pages, gathered on one, and opened from there.
import { expect, test, type Page } from '@playwright/test';
import type { Work } from '../../src/core/api.ts';
import { charactersOf, staff, VOICE_WITH_PHOTO, works } from './demo/catalog.ts';
import { answer, BANGUMI, FAVOURITES as COMPARED, SYNCED } from './settings-screens.ts';
import { FAVOURITES, favour, noFavouriteWorks, ORIGIN, connect, setStage, type Stage } from './stage.ts';

let stage: Stage, page: Page, errors: string[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'favourites');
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
  const { items } = await stage.core.api<{ items: { id: string }[] }>('/favourites');
  for (const { id } of items) await stage.core.api(`/favourites/${id}`, { favourite: false });
});
test.afterEach(async () => {
  expect(errors).toEqual([]);
  await page.context().close();
});
const heart = () => page.locator('.exploration-frame:not([hidden]) .profile-head .favorite-toggle');
const tiles = () => page.locator('.favourite-tile');
const saved = async () =>
  (await stage.core.api<{ items: { id: string }[] }>('/favourites')).items.map(item => item.id);

test('marks a character on its page and finds it among the favourites', async () => {
  const work = works[0],
    [character] = charactersOf(work);
  const own = (await stage.core.api<Work[]>('/works')).find(w => w.original_title === work.title)!;
  await page.goto(`${ORIGIN}/#/library/work/${own.id}`);
  await page.locator('.cast-character').first().click({ timeout: 20_000 });
  await expect(heart()).toHaveAttribute('aria-pressed', 'false');
  await expect(heart()).toBeEnabled();
  const place = await heart().boundingBox();
  await heart().click();
  await expect(heart()).toHaveAttribute('aria-pressed', 'true');
  expect(await heart().boundingBox()).toEqual(place);
  await expect.poll(saved).toHaveLength(1);
  await page.goto(`${ORIGIN}/#/favourites`);
  await expect(tiles()).toHaveCount(1);
  await expect(tiles()).toContainText(/\S/);
  expect(await saved()).toEqual([expect.stringMatching(/^c\d+$/)]);
  expect(character.id).toMatch(/^c\d+$/);
});

test('someone found by search opens over a favourite and closes back onto it', async () => {
  await favour(stage.core);
  // Studios are known from the works Core has read. By itself it reads them in no particular order.
  const made = (await stage.core.api<Work[]>('/works')).find(work => work.developer === 'Clover Garden')!;
  await stage.core.api(`/works/${made.id}/exploration`);
  const [id] = FAVOURITES.characters;
  await page.goto(`${ORIGIN}/#/favourites/${id}`);
  await expect(heart()).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
  const name = page.locator('.exploration-frame:not([hidden]) .profile-head h1:visible');
  const before = await name.innerText();
  const studios = page.getByRole('group', { name: 'Studios' }).getByRole('option');
  await expect(async () => {
    if (!(await page.getByRole('combobox').isVisible())) await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill('');
    await page.getByRole('combobox').fill('Clover Garden');
    await expect(studios).toHaveCount(1, { timeout: 1500 });
  }).toPass({ timeout: 60_000 });
  await studios.click();
  await expect(page.locator('.profile-head h1:visible')).toContainText('Clover Garden');
  await expect(page).toHaveURL(new RegExp(`#/favourites/${id}$`));
  await page.getByRole('button', { name: 'Back' }).first().click();
  await expect(name).toHaveText(before);
});

test('shows one kind at a time, opens a page with its own address, and comes back to each', async () => {
  await favour(stage.core);
  await page.goto(`${ORIGIN}/#/favourites`);
  await expect(tiles()).toHaveCount(12);
  await page
    .getByRole('radio', { name: 'Characters' })
    .or(page.getByRole('button', { name: 'Characters' }))
    .first()
    .click();
  await expect(tiles()).toHaveCount(FAVOURITES.characters.length);
  await tiles().last().click();
  await expect(page).toHaveURL(new RegExp(`#/favourites/${FAVOURITES.characters[0]}$`));
  // From the character into a work, and back the same way.
  await page.locator('.profile .work-tile, .profile .work-card').first().click({ timeout: 20_000 });
  await expect(page).toHaveURL(/#\/favourites\/c\d+\/work\//);
  await expect(page.locator('.work-actions:visible')).toBeVisible();
  await page.goBack();
  await expect(heart()).toHaveAttribute('aria-pressed', 'true');
  await heart().click();
  await expect.poll(saved).not.toContain(FAVOURITES.characters[0]);
  await page
    .locator('.page-bar:visible')
    .getByRole('button', { name: /Favourites|Back/ })
    .first()
    .click();
  await expect(page).toHaveURL(/#\/favourites$/);
  await expect(tiles()).toHaveCount(FAVOURITES.characters.length - 1);
});

test('opens a favourite by its address alone, and says when there is none', async () => {
  await favour(stage.core, ['p500']);
  await page.goto(`${ORIGIN}/#/favourites/p500`);
  await expect(page.locator('.profile h1')).toHaveText(works[0].studio);
  await page.locator('.page-bar:visible').getByRole('button').first().click();
  await expect(page).toHaveURL(/#\/favourites$/);
  await expect(tiles()).toHaveCount(1);
  await stage.core.api('/favourites/p500', { favourite: false });
  await noFavouriteWorks(page, stage.core);
  await page.reload();
  await expect(page.getByText('No favourites yet')).toBeVisible();
});

test('shows the photograph of a voice, and names the way back when opened by address alone', async () => {
  await favour(stage.core, [VOICE_WITH_PHOTO, 's951']);
  await page.goto(`${ORIGIN}/#/favourites`);
  await expect(tiles().locator('img')).toHaveCount(1, { timeout: 20_000 });
  await tiles()
    .filter({ has: page.locator('img') })
    .click();
  const shown = page.locator('.exploration-frame:not([hidden])'),
    { name } = staff.find(s => s.id === VOICE_WITH_PHOTO)!;
  await expect(page).toHaveURL(new RegExp(`#/favourites/${VOICE_WITH_PHOTO}$`));
  await expect(shown.locator('h1')).toHaveText(name);
  await page.reload();
  await expect(shown.locator('h1')).toHaveText(name);
  await expect(heart()).toHaveAttribute('aria-pressed', 'true');
  await expect(shown.locator('.person-avatar img')).toBeVisible({ timeout: 20_000 });
  await shown.locator('.role-card button').first().click({ timeout: 20_000 });
  await expect(shown.locator('.page-bar')).toContainText(name);
  await shown.locator('.page-bar').getByRole('button').first().click();
  await expect(shown.locator('h1')).toHaveText(name);
  await expect(shown.locator('.role-card').first()).toBeVisible();
});

test('asks before the first sync with Bangumi, and sends exactly what was shown', async () => {
  const sent: [string, unknown][] = [];
  let state: Record<string, unknown> = { connected: true, enabled: false };
  await answer(page, '/bangumi(/preview)?', BANGUMI);
  await page.route(/\/api\/bangumi\/favourites(\/\w+)?$/, async route => {
    const action = /favourites\/(\w+)$/.exec(route.request().url())?.[1];
    if (action) {
      const body = route.request().postDataJSON();
      sent.push([action, body]);
      if (action === 'settings') state = { ...COMPARED };
      if (action === 'skip')
        state = {
          ...COMPARED,
          fingerprint: 'f2',
          changes: COMPARED.changes.map(c =>
            c.entity.id === body.entity_id ? { ...c, skipped: body.skipped } : c,
          ),
        };
      if (action === 'confirm') state = { ...state, confirmed: true, changes: [], making: 0 };
    }
    await route.fulfill({ json: state });
  });
  await page.goto(`${ORIGIN}/#/settings/sync`);
  const toggle = page.getByRole('switch', { name: 'Sync favourites' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await page.getByText('Ready: 3 favourites to add').waitFor();
  await page.locator('.set-attention').getByRole('button', { name: 'Review' }).click();
  const sheet = page.locator('.sheet[open]');
  await sheet.getByRole('checkbox', { name: /Hoshino Mio|星野 澪/ }).click();
  await sheet.getByRole('button', { name: 'Sync 2' }).click();
  await expect(page.getByText('In sync both ways')).toBeVisible();
  expect(sent).toEqual([
    ['settings', { enabled: true }],
    ['skip', { entity_id: 'c2001', skipped: true }],
    ['confirm', { fingerprint: 'f2' }],
  ]);
});

test('gathers the games with a heart, and a heart taken away on the page of one takes it off', async () => {
  const hearted = async () =>
    (await stage.core.api<Work[]>('/works')).filter(work => work.favorite).map(work => work.id);
  const before = await hearted();
  expect(before.length).toBeGreaterThan(1);
  await page.goto(`${ORIGIN}/#/favourites`);
  const games = page.getByRole('region', { name: /^Games/ });
  await expect(games.locator('.work-card')).toHaveCount(Math.min(before.length, 12));
  const id = (await games.locator('.work-card').first().getAttribute('data-work-id'))!;
  await games.locator('.work-card-open').first().click();
  await expect(page).toHaveURL(new RegExp(`#/favourites/work/${id}$`));
  const mark = page.locator('.work-actions:visible').getByRole('button', { name: 'Favourites' });
  await mark.click();
  await expect.poll(hearted).not.toContain(id);
  await page.goBack();
  await expect(page.locator(`.favourites .work-card[data-work-id="${id}"]`)).toHaveCount(0);
  const { revision } = (await stage.core.api<Work[]>('/works')).find(work => work.id === id)!;
  await stage.core.api(`/works/${id}`, { revision, favorite: true });
});

test('brings favourites in from Bangumi on the page itself, and shows those that are only there', async () => {
  const sent: string[] = [];
  let state: object = { connected: true, enabled: false };
  await noFavouriteWorks(page, stage.core);
  await page.route(/\/api\/bangumi\/favourites(\/\w+)?$/, async route => {
    const action = /favourites\/(\w+)$/.exec(route.request().url())?.[1];
    if (action) sent.push(action);
    if (action === 'settings') state = COMPARED;
    if (action === 'confirm') state = SYNCED;
    await route.fulfill({ json: state });
  });
  await page.goto(`${ORIGIN}/#/favourites`);
  await page.locator('.empty-state').getByRole('button', { name: 'Bring in from Bangumi' }).click();
  await page.getByText('Ready: 3 favourites to add').waitFor();
  expect(sent).toEqual(['settings']);
  await page.locator('.favourites').getByRole('button', { name: 'Review' }).click();
  await page.locator('.sheet[open]').getByRole('button', { name: 'Sync 3' }).click();
  await expect(page.locator('.favourites-synced')).toContainText('In sync both ways');
  expect(sent).toEqual(['settings', 'confirm']);
  const only = page.getByRole('region', { name: /^Only on Bangumi/ }).getByRole('link');
  await expect(only).toHaveCount(2);
  await expect(only.first()).toHaveAttribute('href', 'https://bgm.tv/character/7005');
  // They are no favourites of this collection: nothing here was marked.
  expect(await saved()).toEqual([]);
});
