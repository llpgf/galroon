import type { Page } from '@playwright/test';
import type { DemoCore } from './demo/core.ts';

export type Screen = {
  name: string;
  theme: 'dark' | 'light';
  language: 'zh-TW' | 'en';
  width: number;
  height: number;
  full?: boolean;
  go: (page: Page, core: DemoCore) => Promise<void>;
};

const visit = (hash: string) => async (page: Page) => {
  await page.evaluate(h => {
    location.hash = h;
  }, hash);
  await page.waitForTimeout(500);
};
const work = (title: string, then?: (page: Page) => Promise<void>) => async (page: Page, core: DemoCore) => {
  const works = await core.api<{ id: string; title: string }[]>('/works');
  await visit(`#/library/work/${works.find(w => w.title === title)!.id}`)(page);
  await page.waitForTimeout(2500);
  await then?.(page);
};
const list = (name: string, then?: (page: Page) => Promise<void>) => async (page: Page, core: DemoCore) => {
  for (const [path, prefix] of [
    ['/lists', ''],
    ['/smart-lists', 'smart/'],
  ]) {
    const { lists } = await core.api<{ lists: { id: string; name: string }[] }>(path);
    const found = lists.find(l => l.name === name);
    if (found) await visit(`#/lists/${prefix}${found.id}`)(page);
  }
  await page.waitForTimeout(1200);
  await then?.(page);
};
const tags = (then?: (page: Page) => Promise<void>) => async (page: Page) => {
  await visit('#/library')(page);
  await page.locator('.filter-toggle').click();
  await page.locator('.facet').first().locator('header .btn').click();
  await page.waitForTimeout(700);
  await then?.(page);
};
const press = (keys: string, then?: (page: Page) => Promise<void>) => async (page: Page) => {
  await visit('#/library')(page);
  await page.waitForTimeout(800);
  await page.keyboard.press(keys);
  await then?.(page);
  await page.waitForTimeout(500);
};
const ROUTES: [string, Screen['go'], boolean?][] = [
  ['home', async () => {}, true],
  ['library', visit('#/library')],
  [
    'library-filter',
    async page => {
      await visit('#/library')(page);
      await page.locator('.filter-toggle').click();
    },
  ],
  [
    'library-hover',
    async page => {
      await visit('#/library')(page);
      await page.waitForTimeout(800);
      await page.locator('.work-grid .work-card').nth(3).locator('.work-card-open').hover();
      await page.locator('.work-grid .work-card').nth(3).locator('.popover-anchor button').first().click();
    },
  ],
  [
    'library-list',
    async page => {
      await visit('#/library')(page);
      await page.locator('.library-bar .segmented button').last().click();
    },
  ],
  ['palette', press('Control+k', async page => page.keyboard.type('夏'))],
  ['work', work('夏空のアステリズム'), true],
  ['work-bare', work('路地裏ねこ喫茶')],
  ['lists', visit('#/lists')],
  [
    'lists-new',
    async page => {
      await visit('#/lists')(page);
      await page.locator('.new-list .btn').click();
    },
  ],
  ['list', list('夏天要玩的')],
  [
    'list-entry',
    list('等特價', async page => {
      await page.locator('.list-entry').nth(1).hover();
      await page.locator('.list-entry').nth(1).locator('.list-entry-menu button').first().click();
    }),
  ],
  [
    'list-note',
    list('推薦給新手的第一部', async page => {
      await page.locator('.list-entry-note').click();
      await page.waitForTimeout(500);
    }),
  ],
  ['list-add', list('夏天要玩的', async page => page.locator('.list-actions .btn').first().click())],
  ['list-smart', list('今年想玩的')],
  ['list-rules', list('今年想玩的', async page => page.locator('.list-actions .btn').first().click())],
  [
    'list-rules-more',
    list('今年想玩的', async page => {
      await page.locator('.list-actions .btn').first().click();
      await page.locator('.rule-add .btn').nth(1).click();
      const group = page.locator('.rule-group.nested').first();
      await group.locator('select').nth(1).selectOption('edition');
      await group.locator('.rule-value').nth(4).click();
      await page.locator('.rule-group:not(.nested) > .rule-add .btn').first().click();
      const added = page.locator('.rule-group:not(.nested) > .rule-line').last();
      await added.locator('select').first().selectOption('personal_tags');
      await added.locator('.popover-anchor .btn').click();
      await page.waitForTimeout(600);
    }),
  ],
  [
    'add-to-list',
    work('夏空のアステリズム', async page => {
      await page.locator('.work-actions .btn-icon').nth(1).click();
      await page.waitForTimeout(500);
    }),
  ],
  ['tags', tags()],
  [
    'tags-works',
    tags(async page => {
      await page.locator('.manage-name').first().click();
      await page.waitForTimeout(700);
    }),
  ],
  ['stats', visit('#/stats'), true],
  ['organize', visit('#/organize'), true],
  ['tasks', visit('#/tasks'), true],
  ['sources', visit('#/sources')],
  ['quarantine', visit('#/quarantine')],
  ['settings', visit('#/settings'), true],
];
export const SCREENS: Screen[] = [
  ...ROUTES.map(([name, go, full]) => ({
    name: `${name}-dark`,
    theme: 'dark' as const,
    language: 'zh-TW' as const,
    width: 1600,
    height: 900,
    full,
    go,
  })),
  ...ROUTES.filter(([n]) =>
    ['home', 'library', 'work', 'lists', 'list', 'list-rules', 'stats', 'organize', 'settings'].includes(n),
  ).map(([name, go]) => ({
    name: `${name}-light`,
    theme: 'light' as const,
    language: 'zh-TW' as const,
    width: 1600,
    height: 900,
    go,
  })),
  ...ROUTES.filter(([n]) =>
    ['home', 'library', 'work', 'lists', 'list', 'list-rules', 'stats'].includes(n),
  ).map(([name, go]) => ({
    name: `${name}-phone`,
    theme: 'dark' as const,
    language: 'zh-TW' as const,
    width: 390,
    height: 844,
    go,
  })),
  ...ROUTES.filter(([n]) =>
    ['home', 'work', 'list-smart', 'list-rules', 'stats', 'tags', 'organize'].includes(n),
  ).map(([name, go]) => ({
    name: `${name}-en`,
    theme: 'dark' as const,
    language: 'en' as const,
    width: 1280,
    height: 800,
    go,
  })),
];
