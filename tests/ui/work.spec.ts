// The work page below its title: files, copies to this computer, editing, and exploring from one work to the next.
import { expect, test, type Page } from '@playwright/test';
import type { Work } from '../../src/core/api.ts';
import { actAsPc } from './pc.ts';
import { ORIGIN, connect, setStage, type Stage } from './stage.ts';

const ONE = '夏空のアステリズム',
  TWO = '千年桜と狐の嫁入り',
  OTHER = '月下のカンパネラ',
  LAST = '夕凪カレンダー';
let stage: Stage, page: Page, errors: string[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'work');
  // VNDB is asked slowly and one work at a time; have what these pages show ready before anyone looks.
  for (const title of [ONE, TWO, OTHER, LAST])
    await stage.core.api(`/works/${(await byTitle(title)).id}/exploration?spoilers=false`);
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
const byTitle = async (title: string) =>
  (await stage.core.api<Work[]>('/works')).find(work => work.original_title === title)!;
const openWork = async (title: string) => {
  const { id } = await byTitle(title);
  await page.goto(`${ORIGIN}/#/library/work/${id}`);
  await expect(page.locator('.cast-character').first()).toBeVisible({ timeout: 20_000 });
  return id;
};
const button = (name: string | RegExp, within = page.locator('body')) =>
  within.getByRole('button', { name, exact: typeof name === 'string' });
const sheet = () => page.locator('.sheet[open]').last();
const pc = () => page.evaluate(() => (window as any).__pc);

test('copies the game to this computer and goes on after the sheet is closed', async () => {
  await actAsPc(page, stage.core);
  await openWork(ONE);
  await button('Copy to this PC', page.locator('.quick-files')).click();
  // What is needed to play is ticked; bonus material is not.

  const ticked = sheet().locator('.check-rows input:checked');
  await expect(ticked).toHaveCount(3);
  await expect(button('Start copying', sheet())).toBeDisabled();
  await button('Choose folder', sheet()).click();
  await expect(sheet().getByText(`D:\\Games\\${ONE}`)).toBeVisible();
  await button('Start copying', sheet()).click();
  await expect(sheet().getByText('40%')).toBeVisible();
  await button('Close', sheet()).click();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(page.locator('.quick-files')).toContainText('40%');
  await page.evaluate(() => ((window as any).__finishCopy = true));
  await expect(page.locator('.toast')).toContainText('Copied to D:\\Games');
  const { copies } = await pc();
  expect(copies).toHaveLength(1);
  expect(copies[0]).toMatchObject({ destination: 'D:\\Games', folder: ONE, extract: false });
  expect(copies[0].items).toHaveLength(3);
  // From now on the page says that it is here.
  await expect(page.locator('.copies-here')).toContainText('On this PC');
});

test('remembers what is on this computer, opens it again and gives the space back', async () => {
  const id = await openWork(ONE);
  await actAsPc(page, stage.core, false, [
    {
      work: id,
      title: ONE,
      folder: 'D:\\Games\\Sky',
      bytes: 3 * 1024 ** 3,
      copied: 1764900000,
      changed_names: ['save/slot1.dat'],
    },
    {
      work: 'left',
      title: 'Left the collection',
      folder: 'E:\\Old',
      bytes: 0,
      copied: 1754900000,
      state: 'gone',
    },
  ]);
  await page.reload();
  const here = page.locator('.copies-here');
  await expect(here).toContainText('On this PC');
  await button('Open the copy on this PC', here).click();
  expect((await pc()).revealed).toEqual(['D:\\Games\\Sky']);

  await page.locator('nav [data-view="copies"]').click();
  const rows = page.locator('.copies-page .copy-list li');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('.copy-drives')).toContainText('212.0 GiB free');
  await expect(rows.nth(1)).toContainText('Not there any more');
  await button('Take Left the collection off this list').click();
  await expect(rows).toHaveCount(1);

  // It says what would be lost, and a folder in use stays where it is.
  await page.evaluate(() => ((window as any).__busyFolder = true));
  await button(/^Remove the copy of/, rows.first()).click();
  await expect(sheet()).toContainText('save/slot1.dat');
  await button(/^Move to the Recycle Bin/, sheet()).click();
  await expect(sheet()).toContainText('Something in it may be open');
  await page.evaluate(() => ((window as any).__busyFolder = false));
  await button(/^Move to the Recycle Bin/, sheet()).click();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(page.locator('.copies-page')).toContainText('Nothing copied here yet');
});

test('the facts under the title are whole at every width, and no line begins with a dot', async () => {
  await openWork(ONE);
  for (const width of [1440, 1100, 900, 780, 375]) {
    await page.setViewportSize({ width, height: 860 });
    // The new width reaches the page a moment later.
    await page.waitForFunction(
      wide => innerWidth === wide && new Promise(done => setTimeout(() => done(true), 250)),
      width,
    );
    const facts = await page.locator('.work-facts').evaluate(line => {
      const shown = line.getBoundingClientRect(),
        inset = getComputedStyle(line).clipPath.match(/inset\(.* (\S+)px\)/);
      const from = shown.left + Number(inset?.[1] ?? 0);
      return [...line.children].map(fact => {
        const text = document.createRange();
        text.selectNodeContents(fact);
        const dot = getComputedStyle(fact, '::before'),
          { left, top } = text.getBoundingClientRect();
        const spot = fact.getBoundingClientRect().left + parseFloat(dot.left);
        return {
          whole: left >= from,
          top,
          left,
          dotted: dot.content !== 'none' && spot + parseFloat(dot.width) > from,
        };
      });
    });
    const title = await page.locator('.work-names h1').evaluate(h1 => h1.getBoundingClientRect().left);
    facts.forEach((fact, i) => {
      const begins = i === 0 || fact.left <= facts[i - 1].left;
      expect(fact, `fact ${i} at ${width}`).toMatchObject({ whole: true });
      if (!begins) return;
      expect(fact.dotted, `dot before fact ${i} at ${width}`).toBe(false);
      expect(Math.abs(fact.left - title), `edge of fact ${i} at ${width}`).toBeLessThan(3);
    });
  }
});

test('asks a paired computer once where the source is, then opens the folder', async () => {
  await actAsPc(page, stage.core, true);
  await openWork(ONE);
  await button('Open folder', page.locator('.quick-files')).click();
  await sheet().getByRole('textbox').fill('Z:\\Galgame');
  await expect(sheet().locator('.mapping.example')).toContainText('Z:\\Galgame\\');
  await button('Save & open', sheet()).click();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect.poll(async () => (await pc()).revealed.length).toBe(1);
  await button('Open folder', page.locator('.quick-files')).click();
  await expect.poll(async () => (await pc()).revealed.length).toBe(2);
  for (const path of (await pc()).revealed) expect(path).toMatch(/^Z:\\Galgame\\.*夏空/);
});

test('protects unsaved details, saves an own title, and goes back to the source', async () => {
  const id = await openWork(OTHER);
  const edit = async () => {
    await button('More options', page.locator('.work-actions')).click();
    await page.locator('.work-actions .menu-item').first().click();
  };
  await edit();
  const title = sheet().getByRole('textbox', { name: 'Display title' });
  await title.fill('Moonlit Campanella');
  // Something else about it changes meanwhile, as when Core fills in a field. That does not get in the way.
  const { revision } = await stage.core.api<Work>(`/works/${id}`);
  await stage.core.api(`/works/${id}`, { revision, notes: 'Changed meanwhile' });
  await page.keyboard.press('Escape');
  await expect(sheet()).toContainText('Discard unsaved changes?');
  await button('Keep editing', sheet()).click();
  await expect(title).toHaveValue('Moonlit Campanella');
  await button('Save', sheet()).click();
  await expect(page.locator('.work-info h1')).toHaveText('Moonlit Campanella');
  await edit();
  await button(/^Source of Display title: Your version/, sheet()).click();
  await sheet().locator('.source-option').first().click();
  await expect(title).not.toHaveValue('Moonlit Campanella');
  await button('Save', sheet()).click();
  await expect(page.locator('.sheet[open]')).toHaveCount(0);
  await expect(page.locator('.work-info h1')).not.toHaveText('Moonlit Campanella');
  expect((await stage.core.api<Work>(`/works/${id}`)).title).not.toBe('Moonlit Campanella');
});

test('explores from a character to a voice and into another work, and back the same way', async () => {
  await openWork(ONE);
  const character = page.locator('.cast-character').first(),
    name = (await character.locator('strong').textContent())!;
  await character.focus();
  await page.keyboard.press('Enter');
  const shown = page.locator('.exploration-frame:not([hidden])');
  await expect(shown.locator('h1')).toHaveText(name);
  await expect(shown.locator('.page-crumb')).toHaveText(ONE);
  await shown.locator('.work-tile-parts button').first().click();
  await expect(shown.locator('.page-crumb')).toHaveText(name);
  // Works already here say so, and narrowing to them keeps only those.
  // The page comes from VNDB, whose requests take turns with the ones in the background.
  await expect(shown.locator('.work-tile-owned').first()).toBeVisible({ timeout: 20_000 });
  const all = await shown.locator('.work-tile').count();
  await shown.getByRole('radio', { name: /^In collection/ }).click();
  await expect(shown.locator('.work-tile:not([data-owned])')).toHaveCount(0);
  expect(await shown.locator('.work-tile').count()).toBeLessThanOrEqual(all);
  await button('Back', shown.locator('.page-bar')).click();
  await button('Back', shown.locator('.page-bar')).click();
  await expect(shown.locator('.work-info h1')).toHaveText(ONE);
  await expect(character).toBeFocused();
});

test('opens what a card shows from anywhere on it that is not another link', async () => {
  await openWork(ONE);
  const shown = page.locator('.exploration-frame:not([hidden])'),
    back = () => button('Back', shown.locator('.page-bar')).click();
  /** A press on the words themselves, wherever the button behind them ends. */
  const press = async (words: ReturnType<Page['locator']>, x: number) => {
    await words.scrollIntoViewIfNeeded();
    const box = (await words.boundingBox())!;
    await page.mouse.click(box.x + x, box.y + box.height / 2);
  };
  const cast = page.locator('.cast-large > li').first(),
    name = (await cast.locator('strong').textContent())!;
  await press(cast.locator('.cast-voice'), 4);
  await expect(shown.locator('h1')).toHaveText(name);
  // The work of a character, by its row: the one we came from, so its page is back as it was.
  await press(shown.locator('.work-tile[data-row] .work-tile-facts').first(), 4);
  await expect(shown.locator('.work-info h1')).toHaveText(ONE);
  await cast.locator('.cast-voice button').click();
  await expect(shown.locator('.role-card').first()).toBeVisible({ timeout: 20_000 });
  const role = shown.locator('.role-card').first(),
    part = (await role.locator('.role-character strong').textContent())!;
  await role.locator('.portrait').click();
  await expect(shown.locator('h1')).toHaveText(part);
  await back();
  await expect(shown.locator('.role-card').first()).toBeVisible();
});

test('shows the photograph Bangumi has of a voice, and initials where it has none', async () => {
  await openWork(ONE);
  const shown = page.locator('.exploration-frame:not([hidden])');
  await page.locator('.cast-voice button').first().click();
  await expect(shown.locator('.person-avatar img')).toBeVisible({ timeout: 20_000 });
  await expect(shown.getByRole('link', { name: /^Bangumi/ })).toHaveAttribute(
    'href',
    'https://bgm.tv/person/9001',
  );
  await button('Back', shown.locator('.page-bar')).click();
  await page.locator('.cast-voice button').nth(1).click();
  await expect(shown.locator('.role-card').first()).toBeVisible({ timeout: 20_000 });
  await expect(shown.locator('.person-avatar')).toHaveText(/^\S{1,2}$/);
  await expect(shown.locator('.person-avatar img')).toHaveCount(0);
});

test('keeps the heading of a profile where it is while its works arrive', async () => {
  await openWork(ONE);
  let arrive = () => {};
  const wait = new Promise<void>(ok => {
    arrive = ok;
  });
  await page.route(/\/api\/people\/s900\?/, async route => {
    await wait;
    await route.fallback();
  });
  await page.locator('.cast-voice button').first().click();
  const shown = page.locator('.exploration-frame:not([hidden])'),
    top = async (what: string) => (await shown.locator(what).first().boundingBox())!.y;
  await expect(shown.locator('.profile-figures')).toBeVisible();
  const before = [await top('h1'), await top('.profile-figures')];
  arrive();
  await expect(shown.locator('.role-card').first()).toBeVisible({ timeout: 20_000 });
  expect([await top('h1'), await top('.profile-figures')]).toEqual(before);
});

test('keeps files folded for one edition, and compares and prefers between two', async () => {
  await openWork(ONE);
  const section = page.locator('#work-files');
  await expect(section.locator('.part-row')).toHaveCount(0);
  await button('Editions and file details', page.locator('.quick-files')).click();
  await expect(section.locator('.part-row')).toHaveCount(6);
  await openWork(TWO);
  await expect(section.locator('.part-row')).toHaveCount(3);
  await button('Compare editions', section).click();
  await expect(sheet().getByRole('columnheader')).toHaveCount(2);
  await expect(sheet().getByRole('row', { name: /^Languages/ })).toContainText('Japanese');
  await button('Use as preferred edition', sheet()).last().click();
  await expect(sheet().locator('[aria-pressed="true"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(section.locator('.prefer-toggle[aria-pressed="true"]')).toHaveCount(1);
  expect((await byTitle(TWO)).preferred_release_id).toBeTruthy();
});

test('hides a character after review and can bring it back from the history', async () => {
  await openWork(LAST);
  const cast = page.locator('.cast-character'),
    before = await cast.count(),
    name = (await cast.first().locator('strong').textContent())!;
  const edit = () => button('Edit relationships', page.locator('#work-related')).click();
  await edit();
  await button(`Hide: ${name}`, sheet()).click();
  await button('Review 1 change', sheet()).click();
  await expect(sheet().locator('.change-rows')).toContainText(name);
  await button('Save changes', sheet()).click();
  await expect(cast).toHaveCount(before - 1);
  await edit();
  await sheet().getByText('Decision history').click();
  await button('Use previous state', sheet()).click();
  await button('Review 1 change', sheet()).click();
  await button('Save changes', sheet()).click();
  await expect(cast).toHaveCount(before);
});

test('a collection cover stays visible when the detail page receives a high source rating', async () => {
  const work = await byTitle(ONE);
  const path = `/works/${work.id}/exploration`;
  const data = await stage.core.api(path + '?spoilers=false');
  data.vn.image = { url: work.cover, sexual: 2, violence: 0 };
  await page.route(`**/api${path}**`, route => route.fulfill({ json: data }));
  await page.goto(`${ORIGIN}/#/home`);
  const cover = page.locator(`.home-row [data-cover="${work.id}"] .cover-art`);
  await expect(cover).toBeVisible();
  const src = await cover.evaluate((img: HTMLImageElement) => img.src);
  // Reloading creates a fresh blob URL even for the same saved picture.
  const contents = async (img: HTMLImageElement) => {
    const bytes = await (await fetch(img.src)).arrayBuffer();
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  };
  const saved = await cover.evaluate(contents);
  await cover.click();
  await expect(page.locator('.cast-character').first()).toBeVisible();
  await expect(page.locator('.work-cover .cover-art')).toHaveAttribute('src', src);
  await expect(page.locator('.work-ambient img').last()).toHaveAttribute('src', src);

  for (const width of [390, 700, 701]) {
    await page.setViewportSize({ width, height: 860 });
    await page.reload();
    await expect(page.locator('.cast-character').first()).toBeVisible();
    const picture = page.locator('.work-cover .cover-art');
    await expect(picture).toBeVisible();
    expect(await picture.evaluate(contents)).toEqual(saved);
  }
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.evaluate(() => localStorage.setItem('galroon.safe', 'true'));
  await page.reload();
  await expect(page.locator('.cast-character').first()).toBeVisible();
  await expect(page.locator('.work-cover .drawn-cover')).toBeVisible();
  await expect(page.locator('.work-cover img, .work-ambient img')).toHaveCount(0);
});

test('a fallback image follows the rating preference when the collection has no cover', async () => {
  await page.addInitScript(() => {
    if (localStorage.getItem('galroon.hideRated') === null) localStorage.setItem('galroon.hideRated', 'true');
  });
  const work = await byTitle(ONE);
  const path = `/works/${work.id}`;
  const data = await stage.core.api(path + '/exploration?spoilers=false');
  data.vn.image = { url: work.cover, violence: 2 };
  await page.route(`**/api${path}`, route => route.fulfill({ json: { ...work, cover: '' } }));
  await page.route(`**/api${path}/exploration**`, route => route.fulfill({ json: data }));
  await openWork(ONE);
  await expect(page.locator('.work-cover')).toHaveAttribute('title', 'Hidden by image rating');
  await expect(page.locator('.work-cover img')).toHaveCount(0);

  await page.evaluate(() => localStorage.setItem('galroon.hideRated', 'false'));
  await page.reload();
  await expect(page.locator('.work-cover .cover-art')).toBeVisible();
});
