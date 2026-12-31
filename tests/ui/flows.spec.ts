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
  // Background credits can add more matches. The header always includes the collection total.
  await expect(page.locator('.page-bar')).toContainText(' of 39 works');
  await expect(cards().first()).toBeVisible();
  expect(await cards().count()).toBeLessThan(39);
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

test('offers what was searched for before, and forgets it on request', async () => {
  await go('#/stats');
  const input = page.locator('.palette-input input'),
    recent = page.getByRole('group', { name: 'Recent searches' }).getByRole('option'),
    names = page.getByRole('group', { name: 'Recent searches' }).locator('.palette-text');
  const look = async (words: string) => {
    await page.keyboard.press('Control+k');
    await input.fill(words);
    // The offer to look online has the words as well, and comes first until the collection has answered.
    await expect(page.getByRole('option').first()).toHaveText(new RegExp('^(?!Search).*' + words));
    await page.keyboard.press('Enter');
    await expect(page.locator('dialog.palette')).toHaveCount(0);
  };
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('group', { name: 'Recently added' })).toBeVisible();
  await expect(recent).toHaveCount(0);
  // Typing alone is not kept.
  await input.fill('コトリ');
  await expect(page.getByRole('option').first()).toContainText('コトリ');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.palette')).toHaveCount(0);
  for (const words of ['夏空', '硝子', 'Clover', '蒼穹', '深海', '夕凪']) await look(words);

  await page.keyboard.press('Control+k');
  // The latest five; what was added lately stays below them.
  await expect(names).toHaveText(['夕凪', '深海', '蒼穹', 'Clover', '硝子']);
  await expect(page.getByRole('group', { name: 'Recently added' })).toBeVisible();
  // The x takes one away without searching for it, and an older one moves up.
  await page.getByRole('button', { name: 'Remove 深海 from history' }).click();
  await expect(names).toHaveText(['夕凪', '蒼穹', 'Clover', '硝子', '夏空']);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');
  // So does a key, for the row chosen, and the one after it is next.
  await expect(recent.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Delete');
  await expect(names).toHaveText(['夕凪', 'Clover', '硝子', '夏空']);
  await expect(recent.nth(1)).toHaveAttribute('aria-selected', 'true');
  // Enter searches for it again, which makes it the latest.
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('Clover');
  await expect(page.getByRole('option').first()).toContainText('Clover Garden');
  // In a field with text in it the same key only edits.
  await page.keyboard.press('Shift+Backspace');
  await expect(input).toHaveValue('Clove');
  await input.fill('');
  await expect(names).toHaveText(['Clover', '夕凪', '硝子', '夏空']);

  // The collection's own box has the same list.
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.palette')).toHaveCount(0);
  await go('#/library');
  await page.getByRole('search').getByRole('textbox').click();
  await expect(page.locator('.history-query')).toHaveText(['Clover', '夕凪', '硝子', '夏空']);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.palette')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await page.getByRole('button', { name: 'Clear search history' }).click();
  await expect(recent).toHaveCount(0);
  await expect(input).toBeFocused();
  await page.reload();
  await page.getByRole('navigation').first().waitFor();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('group', { name: 'Recently added' })).toBeVisible();
  await expect(recent).toHaveCount(0);
});

test('groups the collection by the month works were added, and narrows it to a month or a kind of file', async () => {
  await go('#/library');
  const headings = page.locator('.grid-heading');
  await expect(headings).toHaveCount(6);
  await expect(headings.first()).toContainText(/^[A-Z][a-z]+ \d{4}8$/);
  await expect(headings.last()).toContainText('Date added unknown4');
  await page.locator('.filter-toggle').click();
  const months = page.locator('.facet', { hasText: 'Month added' }).getByRole('button');
  await months.nth(1).click();
  await expect(cards()).toHaveCount(6);
  // One heading alone says nothing.
  await expect(headings).toHaveCount(0);
  await months.nth(1).click();
  const kinds = page.locator('.facet', { hasText: 'Files it has' });
  const soundtrack = kinds.getByRole('button', { name: 'Soundtrack' });
  const having = Number(await soundtrack.locator('small').textContent());
  await soundtrack.click();
  await expect(cards()).toHaveCount(having);
  await soundtrack.click();
  await expect(cards()).toHaveCount(39 - having);
  await expect(page.locator('.filter-chips .chip[data-excluded]')).toHaveText('Soundtrack');
  await soundtrack.click();
  await expect(cards()).toHaveCount(39);

  // The years of the releases, and no headings where they mean nothing or nobody wants them.
  const sort = page.getByRole('combobox', { name: 'Sort by' });
  await sort.selectOption('newest');
  await expect(headings.first()).toHaveText(/^\d{4}\d+$/);
  await sort.selectOption('title');
  await expect(headings).toHaveCount(0);
  await sort.selectOption('added');
  await expect(headings).toHaveCount(6);
  await page.locator('.library-bar-end').getByRole('button', { name: 'More options' }).click();
  await page.getByRole('button', { name: 'Group by month added' }).click();
  await expect(headings).toHaveCount(0);
});

test('looks elsewhere only when asked, below what the collection has', async () => {
  await go('#/stats');
  const asked: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/search/online' && url.searchParams.get('source') === 'vndb')
      asked.push(url.searchParams.get('q')!);
  });
  const input = page.getByRole('combobox'),
    offer = page.getByRole('option', { name: 'VNDB, Bangumi, Steam' });
  await page.keyboard.press('Control+k');
  // One key at a time, as people type.
  await input.pressSequentially('Crown Maiden', { delay: 60 });
  await expect(page.locator('.palette-empty')).toContainText('Crown Maiden');
  await expect(offer).toHaveText(/Search VNDB, Bangumi, Steam for “Crown Maiden”/);
  await expect(offer).toHaveAttribute('aria-selected', 'true');
  expect(asked).toEqual([]);

  // Nothing here has that name, so Enter is enough.
  await page.keyboard.press('Enter');
  const works = page.getByRole('group', { name: /^Works online/ }).getByRole('option');
  // Whoever answers first shows them, and the others only what is new.
  const maidens = works.filter({ hasText: 'Seiya no Crown Maiden' });
  await expect(offer).toHaveCount(0);
  await expect(maidens).toHaveCount(2);
  await expect(maidens.first()).not.toContainText('In collection');
  // A second Enter does not open what has come up meanwhile, nor ask again.
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog.palette')).toBeVisible();
  expect(asked).toEqual(['Crown Maiden']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog.palette')).toHaveCount(0);
  await expect(page.locator('.reference-work h1')).toContainText('Crown Maiden');
  await page.getByRole('button', { name: 'Back' }).first().click();
  await expect(page.locator('.page-bar h1')).toHaveText('Statistics');

  // With results here, Enter opens them and Shift Enter asks. What is here stays as it is.
  await page.keyboard.press('Control+k');
  await input.fill('硝子の街');
  const here = page.getByRole('group', { name: '1 work' }).getByRole('option');
  await expect(here).toHaveCount(1);
  await page.keyboard.press('Shift+Enter');
  await expect(works).toHaveCount(1);
  await expect(works).toContainText('In collection');
  await expect(here).toHaveCount(1);
  await expect(page.getByRole('option').first()).toContainText('硝子の街のソナタ');
  // Other words, and what was found for the old ones is gone.
  await input.fill('佐藤 詩乃');
  await expect(works).toHaveCount(0);
  await page.keyboard.press('Shift+Enter');
  const people = page.getByRole('group', { name: 'Voices and staff online' }).getByRole('option');
  await expect(people).toHaveCount(1);
  await expect(people).toContainText('Also known as 佐藤 詩乃');
  expect(asked).toEqual(['Crown Maiden', '硝子の街', '佐藤 詩乃']);
  await people.click();
  await expect(page.locator('dialog.palette')).toHaveCount(0);
  await expect(page.locator('.page:visible h1')).toBeVisible();
});

test('says why VNDB did not answer and asks again', async () => {
  await go('#/stats');
  await page.route('**/api/search/online?**', route =>
    route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'VNDB returned 429 Too Many Requests. Try again later.',
        code: 'vndb_refused',
        params: { status: '429 Too Many Requests' },
      }),
    }),
  );
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('Clover');
  await expect(page.getByRole('option').first()).toContainText('Clover Garden');
  const shown = await page.getByRole('option').count();
  await page.keyboard.press('Shift+Enter');
  const offer = page.getByRole('option').last();
  await expect(offer).toContainText('VNDB returned 429');
  // The search of the collection is none the worse for it.
  await expect(page.getByRole('option')).toHaveCount(shown);
  await expect(page.locator('.palette [role="alert"]')).toHaveCount(0);
  await expect(page.locator('.notice-danger')).toHaveCount(0);
  await page.unroute('**/api/search/online?**');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', { name: 'Studios online' }).getByRole('option')).toHaveCount(1);
});

test('finds a work by its Chinese title on Bangumi and Steam, as the one VNDB has', async () => {
  await go('#/stats');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('圣夜');
  // Only folders that nobody has given a work yet are called that here.
  await expect(page.getByRole('group', { name: 'Files without a work' }).getByRole('option')).toHaveCount(2);
  await page.keyboard.press('Shift+Enter');
  // One heading for all of them, whoever answered first. Each row has a link to every site that has it.
  const works = page.getByRole('group', { name: 'Works online', exact: true }).getByRole('option');
  const from = (site: string) => works.filter({ has: page.getByTitle('Open on ' + site) });
  await expect(from('Bangumi')).toHaveCount(2);
  await expect(from('Steam')).toHaveCount(2);
  const said = page.getByRole('option', { name: 'Found online' });
  await expect(said).toContainText(/^Found online: VNDB 0 · Bangumi 2 · Steam 2/);
  await expect(said).toContainText('without an account');
  await expect(said).toContainText('Steam · US and Japan stores');
  await expect(from('Bangumi').first()).toContainText('Seiya no Crown Maiden');
  await expect(from('Bangumi').first()).toContainText('圣夜的王冠少女');

  // What VNDB does not have opens where it was found, and the search stays.
  const alone = from('Bangumi').nth(1);
  await expect(alone).toContainText('Opens in the browser');
  await page.context().route(/bgm\.tv/, route => route.fulfill({ body: 'elsewhere' }));
  const opened = page.context().waitForEvent('page');
  await alone.click();
  const elsewhere = await opened;
  await elsewhere.waitForURL('https://bgm.tv/subject/7003');
  await elsewhere.close();
  await expect(page.locator('dialog.palette')).toBeVisible();

  // The icon opens that site instead of the page here, and typing goes on where it was.
  const icon = from('Bangumi').first().getByTitle('Open on Bangumi');
  const again = page.context().waitForEvent('page');
  await icon.click();
  const there = await again;
  await there.waitForURL('https://bgm.tv/subject/7001');
  await there.close();
  await expect(page.locator('dialog.palette')).toBeVisible();

  // Its page here leads on to the others.
  await from('Bangumi').first().click();
  const links = page.locator('.reference-work .work-facts a');
  await expect(links).toHaveText([/VNDB/, /Bangumi/]);
  await expect(links.nth(1)).toHaveAttribute('href', 'https://bgm.tv/subject/7001');
  await page.getByRole('button', { name: 'Back' }).first().click();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('圣夜');
  await page.keyboard.press('Shift+Enter');
  await from('Steam').first().click();
  await expect(links).toHaveText([/VNDB/, /Steam/]);
  await expect(links.nth(1)).toHaveAttribute('href', 'https://store.steampowered.com/app/910021/');
});

test('keeps the row chosen when a slower site adds something above it', async () => {
  await go('#/stats');
  const work = (n: number, more: object) => ({
    ...{ vndb_id: 'v90' + n, title: 'Work ' + n, alttitle: null, released: null, image: null },
    ...{ developers: null, matched: null, owned: null, ...more },
  });
  const person = { id: 's9001', name: 'Someone', original: null, image: null, matched: null, works: 0 };
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/search/online?**', async route => {
    const source = new URL(route.request().url()).searchParams.get('source');
    const groups =
      source === 'vndb'
        ? [
            { kind: 'work', more: true, items: [work(1, {})] },
            { kind: 'person', more: false, items: [person] },
          ]
        : source === 'bangumi'
          ? [{ kind: 'work', more: false, items: [2, 3].map(n => work(n, { page: 'https://bgm.tv/' + n })) }]
          : [];
    if (source === 'bangumi') await held;
    await route.fulfill({ json: { source, groups, failed: null } });
  });
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('zzqqxx');
  await expect(page.locator('.palette-empty')).toBeVisible();
  await page.keyboard.press('Enter');
  const said = page.getByRole('option').first(),
    someone = page.getByRole('option', { name: 'Someone' });
  await expect(said).toHaveText('VNDB 2+ · Steam 0 · Searching Bangumi…');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(someone).toHaveAttribute('aria-selected', 'true');
  release();
  await expect(said).toContainText('Found online: VNDB 2+ · Bangumi 2 · Steam 0');
  await expect(said.locator('small')).toHaveText('Steam · US and Japan stores');
  await expect(page.getByRole('option')).toHaveCount(5);
  await expect(someone).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('option', { selected: true })).toHaveCount(1);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('option', { name: 'Work 3' })).toHaveAttribute('aria-selected', 'true');
  await page.unroute('**/api/search/online?**');
});

for (const [layout, viewport] of Object.entries({
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
}))
  test(`scrolls only the list while online results arrive and with the arrow keys (${layout})`, async () => {
    await page.setViewportSize(viewport);
    await go('#/stats');
    let release = () => {};
    const held = new Promise<void>(resolve => (release = resolve));
    await page.route('**/api/search/online?**', async route => {
      const source = new URL(route.request().url()).searchParams.get('source')!;
      const items = Array.from({ length: 12 }, (_, n) => ({
        ...{ vndb_id: source === 'vndb' ? 'v90' + n : null, title: `Work ${n} on ${source}`, alttitle: null },
        ...{ page: `https://${source}.example/${n}`, released: null, image: null, developers: null },
        ...{ matched: null, owned: null },
      }));
      if (source !== 'vndb') await held;
      await route.fulfill({
        json: { source, groups: [{ kind: 'work', more: false, items }], limited: false, failed: null },
      });
    });
    const palette = page.locator('dialog.palette'),
      list = page.locator('.palette-list'),
      online = page.getByRole('group', { name: 'Works online' }).getByRole('option');
    /** Only the list scrolls: the dialog has nowhere to go, and what is above and below the list stays. */
    const still = async () => {
      expect(await palette.evaluate(e => [e.scrollTop, e.scrollHeight - e.clientHeight])).toEqual([0, 0]);
      const edge = (await palette.boundingBox())!,
        field = (await palette.locator('.palette-input').boundingBox())!,
        // A phone has no footer about keys.
        end = (await (layout === 'phone' ? list : palette.locator('footer')).boundingBox())!;
      expect(Math.abs(field.y - edge.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(end.y + end.height - edge.y - edge.height)).toBeLessThanOrEqual(1);
    };
    await page.keyboard.press('Control+k');
    await palette.getByRole('combobox').fill('夏');
    // The offer to look online comes first until the collection has answered.
    await expect(palette.getByRole('option').first()).toHaveText(/^(?!Search).*夏/);
    await page.keyboard.press('Shift+Enter');
    await expect(online).toHaveCount(12);
    await still();
    release();
    await expect(online).toHaveCount(36);
    await still();
    expect(await list.evaluate(e => e.scrollTop)).toBeGreaterThan(0);
    for (const key of [...Array(10).fill('ArrowDown'), ...Array(14).fill('ArrowUp')]) {
      await page.keyboard.press(key);
      await expect(palette.getByRole('option', { selected: true })).toBeInViewport({ ratio: 1 });
      await still();
    }
    await page.unroute('**/api/search/online?**');
  });

test('links a work of the collection to its pages elsewhere', async () => {
  // Paired in the background, soon after Core has started.
  await expect
    .poll(async () => (await byTitle('夏空のアステリズム')).steam_id, { timeout: 40_000 })
    .toBe(910001);
  const { id } = await byTitle('夏空のアステリズム');
  // Known only with an account, which the demo has not.
  await page.route(`**/api/works/${id}`, async route =>
    route.fulfill({ json: { ...(await stage.core.api<Work>('/works/' + id)), bangumi_page: 7000 } }),
  );
  await go('#/library/work/' + id);
  const links = page.locator('.work-facts a');
  await expect(links).toHaveText([/VNDB/, /Bangumi/, /Steam/]);
  expect(await links.evaluateAll(all => all.map(link => (link as HTMLAnchorElement).href))).toEqual([
    'https://vndb.org/v900001',
    'https://bgm.tv/subject/7000',
    'https://store.steampowered.com/app/910001/',
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => links.evaluateAll(all => new Set(all.map(link => link.getBoundingClientRect().top)).size))
    .toBeLessThan(3);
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
  // In the middle of the page, or Playwright scrolls a little itself to reach the card.
  const card = cards().nth(16).locator('.work-card-open');
  await card.evaluate(node => node.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(200);
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(400);
  await card.click();
  await expect(page.locator('.work-info h1')).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.goBack();
  await expect(cards().first()).toBeAttached();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(before, -1);
  // The mouse leaves no ring behind; the keyboard goes on from the same card.
  await expect(card).not.toBeFocused();
  await card.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('.work-info h1')).toBeVisible();
  await page.goBack();
  await expect(card).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(before, -1);
});

test('a phone reaches every page from the bar below', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await go('#/home');
  const bar = page.locator('.side nav').first(),
    more = bar.getByRole('button', { name: 'More' }),
    sheet = page.getByRole('dialog', { name: 'More' });
  // Nothing in the bar has to be scrolled to.
  expect(await bar.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  await more.click();
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(more).toBeFocused();
  for (const [name, hash] of [
    ['Statistics', 'stats'],
    ['Settings', 'settings'],
  ]) {
    await more.click();
    await sheet.getByRole('button', { name }).click();
    await expect(page).toHaveURL(new RegExp('#/' + hash));
    await expect(sheet).toHaveCount(0);
    await expect(more).toHaveAttribute('aria-current', /./);
  }
  await more.click();
  await page.mouse.click(200, 60);
  await expect(sheet).toHaveCount(0);
});

test('a cover fills its frame without being cropped by the browser', async () => {
  await go('#/library');
  await expect(cards().first().locator('.cover-frame[data-shape]')).toBeVisible();
  const covers = await page.locator('.cover-frame[data-shape="tall"] .cover-art').evaluateAll(all =>
    all.map(node => {
      const art = node.getBoundingClientRect(),
        frame = node.parentElement!.getBoundingClientRect(),
        { naturalWidth, naturalHeight } = node as HTMLImageElement;
      return {
        fit: getComputedStyle(node).objectFit,
        covered:
          art.left <= frame.left + 0.5 &&
          art.right >= frame.right - 0.5 &&
          art.top <= frame.top + 0.5 &&
          art.bottom >= frame.bottom - 0.5,
        stretch: art.width / art.height / (naturalWidth / naturalHeight),
      };
    }),
  );
  expect(covers.length).toBeGreaterThan(3);
  for (const cover of covers) {
    expect(cover).toMatchObject({ fit: 'fill', covered: true });
    expect(cover.stretch).toBeCloseTo(1, 1);
  }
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

test('the statuses take a row of their own before one of them is cut off', async () => {
  await go('#/library');
  await expect(cards().first()).toBeVisible();
  const before = page.viewportSize()!;
  const tabs = page.locator('.status-tabs');
  for (const [width, rows] of [
    [1800, 1],
    [1440, 2],
    [1100, 2],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('.library-bar[data-rows]')).toHaveCount(rows - 1);
    expect(await tabs.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  }
  // What opens from the second row stays on the page and clear of the sidebar.
  await page.locator('.tag-filter > button').click();
  const menu = (await page.locator('.tag-filter .popover').boundingBox())!,
    side = (await page.locator('.side').boundingBox())!;
  expect(menu.x).toBeGreaterThanOrEqual(side.x + side.width);
  expect(menu.x + menu.width).toBeLessThanOrEqual(1100);
  await page.keyboard.press('Escape');
  await page.setViewportSize(before);
});

test('online search keeps earlier matches and asks only the site with a next page', async () => {
  await go('#/stats');
  const calls: string[] = [];
  await page.route('**/api/search/online?**', async route => {
    const q = new URL(route.request().url()).searchParams;
    const source = q.get('source'),
      number = Number(q.get('page') || 1);
    calls.push(source + '-' + number);
    const more = source === 'vndb' && number === 1;
    const items = [
      {
        vndb_id: 'v80' + number,
        title: 'Page result ' + number,
        alttitle: null,
        released: null,
        image: null,
        developers: null,
        matched: null,
        owned: null,
      },
    ];
    await route.fulfill({
      json: {
        source,
        groups: source === 'vndb' ? [{ kind: 'work', more, items }] : [],
        next: more ? 2 : undefined,
        failed: null,
      },
    });
  });
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('zzqqxx');
  await expect(page.locator('.palette-empty')).toBeVisible();
  await page.keyboard.press('Enter');
  const action = page.getByRole('option').first();
  await expect(action).toContainText('Next');
  await action.click();
  await expect(page.getByRole('option', { name: 'Page result 2' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Page result 1' })).toBeVisible();
  await expect(action).not.toContainText('Next');
  expect(calls.sort()).toEqual(['bangumi-1', 'steam-1', 'vndb-1', 'vndb-2']);
});
