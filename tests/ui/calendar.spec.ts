// The release calendar on Home: paging through months must not move the page, and the month can be opened out.
import { expect, test, type Page } from '@playwright/test';
import { ORIGIN, connect, setStage, type Stage } from './stage.ts';

let stage: Stage, page: Page, errors: string[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'calendar');
});
test.afterAll(() => stage?.stop());

const now = new Date();
const monthAt = (offset: number) => {
  const date = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
};
const LONG = '寝取らせ温泉旅行2 ～不感症教育ママとふたりの長い長い夜の物語～';
type Row = { released: string; title: string; producers: string[]; image: null; work_id?: string };
const row = (released: string, title: string, producers = ['Studio'], work_id?: string): Row => ({
  released,
  title,
  producers,
  image: null,
  work_id,
});
/** This month is long-winded, the next one terse, the one after empty, the third cannot be read, and the fourth has no days yet. */
const months: Record<string, Row[]> = {
  [monthAt(0)]: [
    ...Array.from({ length: 14 }, (_, i) =>
      row(`${monthAt(0)}-${String(i * 2 + 1).padStart(2, '0')}`, `${LONG}${i}`),
    ),
    ...Array.from({ length: 34 }, (_, i) => row(`${monthAt(0)}-25`, `二十五日の作品${i + 1}`)),
    row(monthAt(0), '日付のない作品'),
  ],
  [monthAt(1)]: [row(`${monthAt(1)}-09`, '短い', []), row(`${monthAt(1)}-20`, '星', [])],
  [monthAt(2)]: [],
  [monthAt(4)]: [row(monthAt(4), '未定の一'), row(monthAt(4), '未定の二')],
};
const serve = (delay: number) =>
  page.route(`${ORIGIN}/api/release-calendar?**`, async route => {
    const month = new URL(route.request().url()).searchParams.get('month')!;
    await new Promise(done => setTimeout(done, delay));
    const releases = months[month];
    if (!releases) return route.fulfill({ status: 502, json: { error: 'VNDB is away', code: 'x' } });
    await route.fulfill({
      json: {
        month,
        current_month: monthAt(0),
        window: 6,
        fetched_at: 1,
        expires_at: 2,
        releases: releases.map((r, i) => ({
          release_id: `r${i}`,
          vn_id: `v7${month.replace('-', '')}${i}`,
          original_title: r.title,
          ...r,
        })),
      },
    });
  });
/**
 * Core matches games and downloads pictures by itself, and Home counts that in a strip above the calendar. The strip
 * can lose a line when such a task ends, which moves the page and is not what these tests are about.
 */
const withoutTasks = () =>
  page.route(`${ORIGIN}/api/jobs?**`, async route => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: stage.core.session.url + url.pathname + url.search });
    await route.fulfill({ response, json: { ...(await response.json()), items: [] } });
  });
const open = async (width: number, delay = 300) => {
  const height = width < 700 ? 800 : 860;
  const context = await page.context().browser()!.newContext({ viewport: { width, height } });
  await page.context().close();
  page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await connect(page, stage.core, 'en');
  await withoutTasks();
  await serve(delay);
  await page.goto(`${ORIGIN}/#/home`);
  await expect(
    calendar()
      .getByText(LONG + '0')
      .first(),
  ).toBeVisible();
  // What is above it has to have arrived, or that would move the calendar.
  await expect(page.locator('.home-row').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await place();
  await page.screenshot({ path: `test-output/ui/calendar-row-${width}.png` });
};
/** Just below the page bar, where the whole month fits on the screen. */
const place = async () => {
  await calendar().evaluate(node => window.scrollBy(0, node.getBoundingClientRect().top - 72));
  await page.waitForTimeout(400);
};
const calendar = () => page.locator('section[aria-labelledby="home-calendar-title"]');
/** Watches every frame while months change: the height of the calendar, where it and its arrows are, and the page. */
const watch = async (change: () => Promise<void>) => {
  await calendar().evaluate(section => {
    const seen = ((window as any).__seen = [] as number[][]);
    const next = [...section.querySelectorAll('header button')].at(-1)!;
    const look = () => {
      const box = section.getBoundingClientRect();
      const arrow = next.getBoundingClientRect();
      seen.push([box.height, box.top, scrollY, arrow.left, arrow.top]);
      (window as any).__watch = requestAnimationFrame(look);
    };
    look();
  });
  await change();
  await page.waitForTimeout(500);
  const seen: number[][] = await page.evaluate(() => {
    cancelAnimationFrame((window as any).__watch);
    return (window as any).__seen;
  });
  const names = ['height', 'top', 'scrollY', 'arrow left', 'arrow top'];
  // How far each of them ever moved. Positions fall between pixels, so rounding them first would see steps of its own.
  return names.map((name, i) => {
    const values = seen.map(s => s[i]);
    return { name, moved: Math.max(...values) - Math.min(...values) };
  });
};
const step = async (name: string, text: RegExp | string) => {
  await calendar().getByRole('button', { name }).click();
  await expect(calendar().getByText(text).first()).toBeVisible();
};

test.beforeEach(async ({ browser }) => {
  errors = [];
  page = await (await browser.newContext()).newPage();
});
test.afterEach(async () => {
  expect(errors).toEqual([]);
  // An answer still on its way through a route would fail once its page is gone.
  await page.unrouteAll({ behavior: 'wait' });
  await page.context().close();
});

for (const width of [1440, 390])
  test(`changing the month moves nothing at ${width}`, async () => {
    await open(width);
    const seen = await watch(async () => {
      await step('Next month', '短い');
      await step('Next month', 'No releases found');
      await step('Next month', /VNDB is away/);
      await step('Next month', '未定の一');
      await step('Previous month', /VNDB is away/);
      await step('This month', LONG + '0');
    });
    for (const { name, moved } of seen) expect(moved, name).toBeLessThan(1);
  });

const expand = () => calendar().getByRole('button', { name: 'Show whole month' }).click();
const agenda = () => calendar().locator('.release-agenda');
for (const width of [1440, 1000, 390])
  test(`the whole month stays as tall as it is while paging at ${width}`, async () => {
    // Five to six reads, so each is a little quicker than in the row.
    await open(width, 120);
    await expand();
    await expect(calendar().getByText(/official Japanese Windows release/)).toBeVisible();
    await expect(agenda()).toContainText('Studio');
    await place();
    await page.screenshot({ path: `test-output/ui/calendar-month-${width}.png` });
    const seen = await watch(async () => {
      for (const text of [
        '短い',
        'No releases found for this month',
        /VNDB is away/,
        '未定の一',
        /VNDB/,
        /VNDB/,
      ]) {
        await calendar().getByRole('button', { name: 'Next month' }).click();
        await expect(agenda()).toContainText(text);
      }
      await calendar().getByRole('button', { name: 'This month' }).click();
      await expect(agenda()).toContainText('Studio');
    });
    for (const { name, moved } of seen) expect(moved, name).toBeLessThan(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });

test('a crowded day lists everything, and the keyboard walks the days', async () => {
  await open(1440, 0);
  await expand();
  const day = calendar().locator(`[data-day="${monthAt(0)}-25"]`);
  await expect(day).toContainText('+32');
  await day.click();
  await expect(day).toHaveAttribute('aria-selected', 'true');
  await expect(agenda().getByRole('listitem')).toHaveCount(35);
  await page.keyboard.press('ArrowUp');
  await expect(calendar().locator(`[data-day="${monthAt(0)}-18"]`)).toBeFocused();
  await expect(agenda()).toContainText('No releases found for this day');
  await calendar()
    .getByRole('button', { name: /Day TBA/ })
    .click();
  await expect(agenda().getByRole('listitem')).toHaveText(/日付のない作品/);
});

test('puts releases without a day after the dated ones', async () => {
  await open(1440, 0);
  await expect(calendar().locator('.release-day h3').last()).toHaveText('Day TBA');
});

test('coming back from a release finds the same month, day and place', async () => {
  await open(1440, 0);
  await expand();
  await calendar().getByRole('button', { name: 'Next month' }).click();
  await calendar()
    .locator(`[data-day="${monthAt(1)}-20"]`)
    .click();
  await expect(agenda()).toContainText('星');
  await place();
  const before = await page.evaluate(() => scrollY);
  await agenda().getByRole('button', { name: '星' }).click();
  await expect(calendar()).toBeHidden();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(agenda()).toContainText('星');
  await expect(calendar().locator(`[data-day="${monthAt(1)}-20"]`)).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(before, -1);
});
