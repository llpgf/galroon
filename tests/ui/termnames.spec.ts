// VNDB's tags and traits in the language of the interface, and one's own names for them, against a real Core.
import { expect, test, type Page } from '@playwright/test';
import type { Work } from '../../src/core/api.ts';
import { ORIGIN, connect, favour, setStage, type Stage } from './stage.ts';

const OUT = process.env.GALROON_UI_OUT;
let stage: Stage, page: Page, errors: string[], asked: URL[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'termnames');
});
test.afterAll(() => stage?.stop());
const start = async (browser: import('@playwright/test').Browser, language: string, width = 1440) => {
  const context = await browser.newContext({ viewport: { width, height: 860 }, reducedMotion: 'reduce' });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  errors = [];
  asked = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/collection') asked.push(url);
  });
  await connect(page, stage.core, language);
};
test.afterEach(async () => {
  expect(errors).toEqual([]);
  await page.context().close();
});
const go = async (hash: string) => {
  await page.goto(`${ORIGIN}/${hash}`);
  await page.getByRole('navigation').first().waitFor();
};
const picture = async (name: string) => {
  if (!OUT) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};
const tagged = async (tag: string) =>
  (await stage.core.api<Work[]>('/works')).find(work => work.tags?.includes(tag))!;

test('a work, a character and the statistics speak the language of the interface', async ({ browser }) => {
  await start(browser, 'zh-TW');
  const work = await tagged('Romance');
  await go(`#/library/work/${work.id}`);
  const romance = page.getByText('戀愛', { exact: true }).first();
  await expect(romance).toBeVisible();
  await expect(page.locator('[title="Romance"]').first()).toBeVisible();
  await picture('work');
  await go('#/favourites/c10');
  await expect(page.locator('dt', { hasText: '頭髮' })).toBeVisible();
  await picture('character');
  await go('#/stats');
  await expect(page.getByText('戲劇', { exact: true }).first()).toBeAttached();
  await picture('stats');
});

test('Simplified Chinese translates work tags and character groups', async ({ browser }) => {
  await start(browser, 'zh-CN');
  const work = await tagged('Romance');
  await go(`#/library/work/${work.id}`);
  await expect(page.getByText('恋爱', { exact: true }).first()).toBeVisible();
  await go('#/favourites/c10');
  await expect(page.locator('dt', { hasText: '头发' })).toBeVisible();
});

test('a tag is found by its translated and its English name, and still filters by the English one', async ({
  browser,
}) => {
  await start(browser, 'zh-TW');
  await go('#/library');
  await page.getByRole('button', { name: '依標籤篩選' }).click();
  const find = page.getByRole('searchbox', { name: '尋找標籤' });
  const option = page.locator('.tag-filter-list').getByRole('button', { name: /^戀愛/ });
  for (const typed of ['romance', '戀愛']) {
    await find.fill(typed);
    await expect(option).toHaveCount(1);
  }
  await picture('filter');
  await option.click();
  await expect
    .poll(() => JSON.parse(asked.at(-1)?.searchParams.get('query') || '{}').filters?.tags)
    .toEqual(['value:romance']);
});

test('one gives a tag a name of ones own, and takes it back', async ({ browser }) => {
  await start(browser, 'zh-TW');
  await go('#/settings/translation');
  await page.getByRole('button', { name: '檢視與修改' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('radio', { name: '全部' }).click();
  await drawer.getByRole('searchbox', { name: '尋找標籤或特徵' }).fill('Romance');
  await picture('settings');
  await drawer.getByRole('button', { name: '修改 Romance 的譯名' }).click();
  await drawer.getByRole('textbox', { name: 'Romance 的譯名' }).fill('談戀愛');
  await page.keyboard.press('Enter');
  await expect(drawer.getByText('談戀愛')).toBeVisible();
  const work = await tagged('Romance');
  await go(`#/library/work/${work.id}`);
  await expect(page.getByText('談戀愛', { exact: true }).first()).toBeVisible();
  await go('#/settings/translation');
  await expect(page.locator('.set-row', { hasText: '你改過 1 個' })).toBeVisible();
  await page.getByRole('button', { name: '檢視與修改' }).click();
  await drawer.getByRole('radio', { name: '全部' }).click();
  await drawer.getByRole('button', { name: '還原 Romance 的譯名' }).click();
  await expect(drawer.getByText('談戀愛')).toHaveCount(0);
  await expect(drawer.getByText('戀愛', { exact: true })).toBeVisible();
});

test('English stays English, and has no names to fill in', async ({ browser }) => {
  await start(browser, 'en');
  const work = await tagged('Romance');
  await go(`#/library/work/${work.id}`);
  await expect(page.getByText('Romance', { exact: true }).first()).toBeVisible();
  await go('#/settings/translation');
  await page.locator('.settings').waitFor();
  await expect(page.getByRole('heading', { name: 'Tag names' })).toHaveCount(0);
});

test('fits a phone, in Japanese', async ({ browser }) => {
  await start(browser, 'ja', 390);
  await go('#/settings/translation');
  await page.getByRole('button', { name: '確認と変更' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await picture('phone-settings');
  await go('#/favourites/c10');
  await expect(page.locator('dt', { hasText: '髪' }).first()).toBeVisible();
  await picture('phone-character');
});

test('Japanese store labels and a former VNDB name appear translated with their original keys', async ({
  browser,
}) => {
  const { id } = await stage.core.api('/works', {
    title: 'Store labels',
    original_title: 'Store labels',
    tags: ['幼なじみ', 'カジュアル', 'Varying Ending Songs'],
  });
  await start(browser, 'zh-TW');
  await go(`#/library/work/${id}`);
  for (const [source, label] of [
    ['幼なじみ', '青梅竹馬'],
    ['カジュアル', '休閒'],
    ['Varying Ending Songs', '多首片尾曲'],
  ]) {
    await expect(page.locator(`[title="${source}"]`).first()).toHaveText(label);
  }
  await picture('store-tags');
  await go('#/library');
  await page.getByRole('button', { name: '依標籤篩選' }).click();
  const find = page.getByRole('searchbox', { name: '尋找標籤' });
  const option = page.locator('.tag-filter-list').getByRole('button', { name: /^青梅竹馬/ });
  for (const typed of ['幼なじみ', '青梅竹馬']) {
    await find.fill(typed);
    await expect(option).toHaveCount(1);
  }
  await option.click();
  await expect
    .poll(() => JSON.parse(asked.at(-1)?.searchParams.get('query') || '{}').filters?.tags)
    .toEqual(['value:幼なじみ']);
});

test('both statistics columns search beyond the preview by source and translated names', async ({
  browser,
}) => {
  await start(browser, 'zh-TW', 390);
  const rows = Array.from({ length: 18 }, (_, i) => ({
    id: 'g' + (90000 + i),
    label: 'Theme ' + i,
    all: 1,
    liked: 0,
  }));
  await page.route('**/api/statistics?*', async route => {
    const data = await stage.core.api('/statistics');
    data.taste.kinks = {
      works: { all: 5, liked: 0 },
      characters: 5,
      tags: [...rows, { id: 'g156', label: 'Lolicon', all: 1, liked: 0 }],
      other_tags: [{ id: 'g154', label: 'Loli Heroine', all: 1, liked: 0 }],
      groups: [
        {
          group: 'Eyes',
          rows: [
            ...rows.slice(0, 9).map((r, i) => ({ ...r, id: 'i' + (90000 + i) })),
            { id: 'i115', label: 'Red', all: 1 },
          ],
        },
      ],
    };
    await route.fulfill({ json: data });
  });
  await go('#/stats');
  const section = page.locator('[aria-labelledby="stats-kinks"]');
  const tags = section.locator('.stats-shares li'),
    traits = section.locator('.stats-groups li');
  await expect(tags).toHaveCount(16);
  await expect(traits).toHaveCount(6);
  await section.getByRole('button', { name: '展開全部標籤和特徵' }).click();
  await expect(tags).toHaveCount(19);
  await expect(traits).toHaveCount(10);
  await section.getByRole('button', { name: '收合' }).click();
  const search = section.getByRole('searchbox');
  await search.fill('Lolicon');
  await expect(tags).toHaveCount(1);
  await expect(tags.first()).toContainText('蘿莉控');
  await section.getByRole('radio', { name: '全部 VNDB 標籤' }).click();
  await search.fill('蘿莉');
  await expect(tags).toHaveCount(2);
  for (const q of ['Red', '紅瞳']) {
    await search.fill(q);
    await expect(traits).toHaveCount(1);
    await expect(traits.first()).toContainText('紅瞳');
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('a ranking can find a rare tag beyond forty and cover privacy leaves text independent', async ({
  browser,
}) => {
  const tags = Array.from({ length: 55 }, (_, i) => 'Coverage series ' + String(i).padStart(2, '0'));
  await stage.core.api('/works', { title: 'Ranking sample', original_title: 'Ranking sample', tags });
  await start(browser, 'en', 390);
  await page.addInitScript(() => {
    localStorage.setItem('galroon.safe', 'true');
    localStorage.setItem('galroon.hideText', 'false');
  });
  await go('#/stats');
  const panel = page.locator('[aria-labelledby="stats-rankings"]');
  await panel.locator('.stats-tabs').getByRole('button', { name: 'Tags', exact: true }).click();
  const search = panel.getByRole('searchbox');
  await search.fill('Coverage series');
  await expect(panel.locator('tbody tr')).toHaveCount(tags.length);
  await search.fill('series 54');
  await expect(panel.locator('tbody tr')).toHaveCount(1);
  await expect(panel.locator('tbody tr')).toContainText(tags[54]);
  await expect(page.locator('#stats-kinks')).toBeVisible();
  await expect(page.locator('.stats-kinks')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

for (const [language, width] of [
  ['en', 1440],
  ['zh-TW', 390],
  ['zh-CN', 700],
  ['ja', 701],
] as const) {
  test(`full distribution, hearts and spoiler scope use the same works in ${language}`, async ({
    browser,
  }) => {
    test.setTimeout(90000);
    await start(browser, language, width);
    await favour(stage.core, ['s902']);
    const endpoint = '/statistics?distribution=true&favorites_only=true&spoilers=true';
    await expect
      .poll(async () => (await stage.core.api(endpoint)).taste.pending, {
        timeout: 60000,
      })
      .toBe(0);
    const data = await stage.core.api(endpoint);
    const likes = page.locator('[aria-labelledby="stats-likes"]');
    const themes = page.locator('[aria-labelledby="stats-kinks"]');
    await go('#/stats');
    const full = likes.getByRole('radio').last();
    await full.click();
    await expect(full).toBeChecked();
    await likes.getByRole('checkbox').first().check();
    await expect(themes.getByRole('checkbox').first()).toBeChecked();
    const answer = page.waitForResponse(response => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/statistics' &&
        ['distribution', 'favorites_only', 'spoilers'].every(key => url.searchParams.get(key) === 'true')
      );
    });
    await themes.getByRole('checkbox').last().check();
    const actual = await (await answer).json();
    expect(actual.found).toEqual(data.found);
    expect(actual.taste.likes.works).toEqual(data.taste.likes.works);
    await expect(likes.getByRole('checkbox').last()).toBeChecked();
    const search = likes.getByRole('searchbox');
    // A saved detail page can supersede a cached trait while the switches are being changed.
    // Compare the rendered members with the same response, including its title indexes.
    const { characters, voices, titles } = actual.taste.likes;
    const trait = characters.traits.find((t: { matches: number[] }) => t.matches.length);
    await search.fill(trait.id);
    const row = likes
      .locator('.stats-shares button')
      .filter({ has: page.locator(`[title="${trait.label}"]`) })
      .first();
    await expect(row.locator('.stats-count small')).toHaveText(trait.all + '/' + characters.characters.all);
    await row.click();
    const members = likes.locator('.stats-tag-matches li');
    await expect(members).toHaveText(trait.matches.map((i: number) => titles[i].title));
    await search.clear();
    await likes.locator('.stats-tag-matches > button').click();
    const voice = voices[0];
    expect(voice.matches).toHaveLength(voice.count);
    await search.fill(voice.id);
    const card = likes.locator('.stats-voices button').first();
    await expect(card).toContainText('/' + voice.with_traits + ' · ');
    await card.click();
    await expect(members).toHaveText(voice.matches.map((i: number) => titles[i].title));
    await likes.locator('.stats-tag-matches > button').last().click();
    await search.clear();
    await likes.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().top - 155));
    await picture('distribution-' + language);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(
      0,
    );
    await likes.getByRole('radio').first().click();
    await expect(search).toHaveCount(0);
    await expect(likes.getByRole('checkbox').last()).toBeChecked();
  });
}
