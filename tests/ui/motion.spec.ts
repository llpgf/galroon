// Movement between and inside pages, for someone who has not asked for less of it. The other tests run without.
import { expect, test, type Page } from '@playwright/test';
import type { Work } from '../../src/core/api.ts';
import { ORIGIN, connect, setStage, type Stage } from './stage.ts';

let stage: Stage, page: Page, errors: string[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'motion');
});
test.afterAll(() => stage?.stop());
test.beforeEach(async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 860 },
    reducedMotion: 'no-preference',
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
/** Holds every running animation at one moment, so it can be looked at. */
const hold = async (ms: number, name: string) => {
  await page.evaluate(ms => {
    // What follows the scrolling of its box has no time.
    for (const animation of document.getAnimations().filter(a => a.timeline instanceof DocumentTimeline)) {
      animation.pause();
      animation.currentTime = ms;
    }
  }, ms);
  await page.screenshot({ path: `test-output/ui/motion-${name}.png`, animations: 'allow' });
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) animation.play();
  });
};
const travelling = () =>
  page.evaluate(() =>
    document
      .getAnimations()
      .some(a => (a.effect as KeyframeEffect | null)?.pseudoElement === '::view-transition-group(cover)'),
  );
const still = () =>
  expect.poll(() => page.evaluate(() => document.documentElement.dataset.passage)).toBeUndefined();

test('a cover travels from its card to the work and back to the same card', async () => {
  await go('#/library');
  await expect(cards().first().locator('.cover-frame[data-shape]')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 700));
  await page.waitForTimeout(700);
  const card = cards().nth(15);
  await card.locator('.work-card-open').click();
  await expect.poll(travelling, { intervals: [10] }).toBe(true);
  await hold(150, 'open');
  await still();
  await expect(page.locator('.work-info h1')).toBeVisible();
  await page.waitForTimeout(300);
  await page.goBack();
  await expect.poll(travelling, { intervals: [10] }).toBe(true);
  await hold(150, 'back');
  await still();
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(700, -1);
  // Nothing keeps a name that would tie the next passage to the wrong cover.
  expect(await page.locator('[data-travels]').count()).toBe(0);
});

test('the way back ends at the cover that was opened, also when the work is on the page twice', async () => {
  await go('#/home');
  await expect(page.locator('.home-row .cover-frame[data-shape]').first()).toBeVisible();
  const ids = await page
    .locator('.home-hero-strip [data-cover]')
    .evaluateAll(all => all.map(cover => cover.getAttribute('data-cover')!));
  const row = page
    .locator('.home-row')
    .filter({ has: page.locator(ids.map(id => `[data-cover="${id}"]`).join()) });
  await row.first().click();
  await expect(page.locator('.work-info h1')).toBeVisible();
  await still();
  await page.goBack();
  await expect(page.locator('.home-row [data-travels]')).toHaveCount(1, { timeout: 1000 });
  await still();
});

test('an owned release travels back to its calendar card in both views', async () => {
  const work = (await stage.core.api<Work[]>('/works')).find(w => w.status === 'backlog' && w.vndb_id)!;
  await page.route('**/api/release-calendar?*', route => {
    const month = new URL(route.request().url()).searchParams.get('month');
    const release = {
      vn_id: work.vndb_id,
      work_id: work.id,
      status: work.status,
      title: work.title,
      image: { url: work.cover },
      producers: [work.developer],
      released: month + '-08',
    };
    return route.fulfill({ json: { month, current_month: month, window: 6, releases: [release] } });
  });
  await go('#/home');
  const calendar = page.locator('.release-calendar');
  await expect(page.locator('.home-row').first()).toBeVisible();
  for (const expanded of [false, true]) {
    if (expanded) await calendar.getByRole('button', { name: 'Show whole month' }).click();
    const card = calendar.locator(expanded ? '.release-entry' : '.release');
    await card.click();
    await expect(page.locator('.work-info h1')).toBeVisible();
    await still();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect.poll(travelling, { intervals: [10] }).toBe(true);
    await expect(card.locator('[data-travels]')).toHaveCount(1, { timeout: 1000 });
    await still();
  }
});

test('going on at once is never held up by a movement', async () => {
  await go('#/library');
  await expect(cards().first()).toBeVisible();
  const menu = page.getByRole('navigation').first();
  for (const name of ['Statistics', 'Home', 'Settings', 'Collection']) {
    await menu.getByRole('button', { name }).click({ timeout: 1500 });
  }
  await expect(page).toHaveURL(/#\/library/);
  await expect(cards().first()).toBeVisible();
  await still();
});

test('the list of settings stays still while the section beside it changes', async () => {
  await go('#/settings');
  const list = page.getByRole('navigation', { name: 'Settings categories' });
  await list.waitFor();
  await still();
  for (const name of ['About', 'Keyboard shortcuts', 'Appearance']) {
    const moved = page.evaluate(async () => {
      const end = performance.now() + 500;
      let moved = false;
      while (performance.now() < end) {
        moved ||= document
          .getAnimations()
          .some(a => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition'));
        await new Promise(requestAnimationFrame);
      }
      return moved;
    });
    await list.getByRole('link', { name }).click();
    await expect(list.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    expect(await moved).toBe(false);
  }
});

/** How the cards move once something does: how many, and whether any changes its place. */
const cardsMoving = () =>
  page.evaluate(
    () =>
      new Promise<{ count: number; gliding: boolean }>(done => {
        const until = performance.now() + 4000;
        const look = () => {
          const found = document
            .getAnimations()
            .map(a => a.effect as KeyframeEffect)
            .filter(effect => effect?.target?.matches?.('.work-card'));
          if (found.length || performance.now() > until)
            done({
              count: found.length,
              gliding: found.some(e =>
                e.getKeyframes().some(k => String(k.transform).startsWith('translate(')),
              ),
            });
          else requestAnimationFrame(look);
        };
        look();
      }),
  );
test('works glide to their new places when the order changes', async () => {
  await go('#/library');
  await expect(cards().first()).toBeVisible();
  await page.waitForTimeout(900);
  const moving = cardsMoving();
  await page.getByRole('combobox', { name: 'Sort by' }).selectOption({ index: 1 });
  expect(await moving).toMatchObject({ gliding: true });
  await hold(120, 'sort');
});

test('after a filter the works come up in place instead of flying over each other', async () => {
  await go('#/library');
  await expect(cards().first()).toBeVisible();
  await page.waitForTimeout(900);
  const moving = cardsMoving();
  await page.getByRole('radio', { name: /^Completed/ }).click();
  const { count, gliding } = await moving;
  expect(count).toBeGreaterThan(3);
  expect(gliding).toBe(false);
  await hold(100, 'filter');
  await expect(cards()).toHaveCount(13);
});

test('the last works stay until the next answer is in', async () => {
  await go('#/library');
  await expect(cards().first()).toBeVisible();
  await page.route('**/api/collection?*', async route => {
    await new Promise(done => setTimeout(done, 700));
    await route.fallback();
  });
  const before = await cards().count();
  await page.getByRole('radio', { name: /^Completed/ }).click();
  await page.waitForTimeout(400);
  const grid = page.locator('.work-grid');
  await expect(grid).toHaveAttribute('aria-busy', 'true');
  await expect(grid).toHaveAttribute('inert', '');
  expect(await cards().count()).toBe(before);
  await expect(cards()).toHaveCount(13);
  await expect(grid).not.toHaveAttribute('inert', '');
});

test('covers lean toward the mouse and lie flat again', async () => {
  await go('#/library');
  const art = cards().nth(2).locator('.work-card-art');
  await expect(art.locator('.cover-frame[data-shape]')).toBeVisible();
  await page.waitForTimeout(900);
  const box = (await art.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.15, { steps: 4 });
  await expect(art).toHaveAttribute('data-tilt', '');
  await page.waitForTimeout(350);
  await page.screenshot({
    path: 'test-output/ui/motion-tilt.png',
    clip: { x: box.x - 220, y: box.y - 40, width: 640, height: box.height + 110 },
  });
  await page.mouse.move(700, 20);
  await expect(art).not.toHaveAttribute('data-tilt', '');
});

test('every press on light and dark counts, however fast they come', async () => {
  await go('#/home');
  await expect(page.locator('.home-row').first()).toBeVisible();
  const at = async (name: string) => {
    const box = (await page.getByRole('radio', { name, exact: true }).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  const light = await at('Light'),
    dark = await at('Dark');
  // With the mouse itself: Playwright would wait for the button to take the press.
  for (const place of [light, dark, light]) {
    await page.mouse.click(...place);
    await page.waitForTimeout(60);
  }
  await still();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).not.toHaveAttribute('data-painting', '');
  await page.mouse.click(...dark);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('closed sheets and menus leave nothing behind', async () => {
  test.setTimeout(20_000);
  await go('#/library');
  await expect(cards().first()).toBeVisible();
  // Onto the button, as a hand would: it only takes clicks while the pointer is over the cover.
  const status = cards().first().locator('.work-card-tools button').first();
  await status.hover({ force: true });
  await status.click();
  await expect(page.locator('.popover')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.popover')).toHaveCount(0);
  await go('#/lists');
  await page
    .getByRole('button', { name: /new list/i })
    .first()
    .click();
  await page.getByRole('button', { name: /Manual list/ }).click();
  await expect(page.locator('dialog.sheet')).toBeVisible();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.sheet')).toHaveCount(0);
  await expect(page.locator('[data-leaving]')).toHaveCount(0);
});

test('the marker of a choice slides to the next one', async () => {
  await go('#/home');
  const nav = page.getByRole('navigation').first();
  await expect(nav).toHaveAttribute('data-glide', 'on');
  const y = () => nav.evaluate(node => parseFloat(node.style.getPropertyValue('--glide-y')));
  const before = await y();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-output/ui/motion-home.png' });
  await page.locator('.home-hero-strip button').nth(3).click();
  await expect.poll(travelling, { intervals: [10] }).toBe(true);
  await expect(page.locator('.home-hero-cover [data-travels]')).toHaveCount(1);
  await hold(140, 'hero');
  await still();
  await nav.getByRole('button', { name: 'Statistics' }).click();
  await expect.poll(y).toBeGreaterThan(before);
});

test('a list can be put in order while its works are still gliding', async () => {
  await go('#/lists');
  await page.evaluate(() => localStorage.setItem('galroon.listView', 'covers'));
  await page.reload();
  await page.locator('.list-tile', { hasText: '音樂神作' }).click();
  const entries = page.locator('.list-entry');
  await expect(entries).toHaveCount(4);
  await still();
  const titles = () => entries.locator('.work-card-open').allInnerTexts();
  const [a, b, c, d] = await titles();
  await entries.first().locator('.list-entry-grip').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect.poll(titles).toEqual([b, c, a, d]);
  await page.waitForTimeout(600);
  await entries.nth(3).locator('.list-entry-grip').dragTo(entries.first());
  await expect.poll(async () => (await titles())[0]).toBe(d);
});

test('the charts move for what is clicked, and never by themselves', async () => {
  await go('#/stats');
  const stats = page.locator('.stats');
  await expect(stats).toBeVisible();
  await hold(260, 'stats-enter');
  await page.waitForTimeout(1200);
  await expect(page.locator('[data-enter]')).toHaveCount(0);
  // The same numbers read again: nothing may move.
  const running = () =>
    page.evaluate(
      () =>
        document
          .getAnimations()
          .filter(a => ((a.effect as KeyframeEffect)?.target as Element)?.closest?.('.stats-body')).length,
    );
  const again = page.waitForResponse(/\/api\/statistics/);
  const works = await stage.core.api<{ id: string; revision: number; favorite: boolean }[]>('/works');
  await stage.core.api(`/works/${works[0].id}`, {
    revision: works[0].revision,
    favorite: !works[0].favorite,
  });
  await again;
  await page.waitForTimeout(80);
  expect(await running()).toBe(0);
  const bar = page.locator('.stats-columns [aria-label^="2026"] .stats-column-bar');
  const before = (await bar.boundingBox())!.height;
  await page.locator('.stats-scope').getByRole('radio', { name: 'Size' }).click();
  await expect(stats).toHaveAttribute('data-moving', 'true');
  await expect.poll(running, { intervals: [10] }).toBeGreaterThan(3);
  await hold(140, 'stats-change');
  await expect(stats).not.toHaveAttribute('data-moving', /./);
  expect((await bar.boundingBox())!.height).toBeCloseTo(before, 0);
  // Whoever opens a work and comes back finds the page standing still.
  await page.locator('.stats-records button').first().click();
  await expect(page.locator('.work-info h1')).toBeVisible();
  await still();
  await page.goBack();
  await expect(stats).toBeVisible();
  expect(await page.locator('[data-enter]').count()).toBe(0);
});
