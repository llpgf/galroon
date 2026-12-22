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
const press = (keys: string, then?: (page: Page) => Promise<void>) => async (page: Page) => {
  await visit('#/library')(page);
  await page.waitForTimeout(800);
  await page.keyboard.press(keys);
  await then?.(page);
  await page.waitForTimeout(500);
};
/** A stage of Organize, then something on it. */
const organize = (stage: 'unmatched' | 'to_file' | 'all', then?: (page: Page) => Promise<void>) => {
  return async (page: Page) => {
    await visit('#/organize')(page);
    await page.locator('#stage-' + stage).click();
    await page.waitForTimeout(1200);
    await then?.(page);
  };
};
/** Opens an item of the matching list; on a phone that is what shows it. */
const inboxItem = (name: string) => async (page: Page) => {
  await page.locator('.inbox-list button', { hasText: name }).click();
  await page.locator('.finder-best').waitFor();
};
const rowMenu = (action: number) => async (page: Page) => {
  const row = page.locator('.all-list li[data-state="matched"]').nth(1);
  await row.locator('.popover-anchor button').first().click();
  await page.locator('.popover .menu-item').nth(action).click();
  await page.locator('dialog.sheet[open]').waitFor();
  await page.waitForTimeout(1500);
  await page.locator('.finder-best[aria-busy]').waitFor({ state: 'detached' });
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
  ['stats', visit('#/stats'), true],
  ['organize', organize('unmatched', inboxItem('硝子の街'))],
  ['organize-choose', organize('unmatched', inboxItem('クラウンメイデン DL'))],
  [
    'organize-nothing',
    organize('unmatched', async page => page.locator('.inbox-list button').first().click()),
  ],
  ['organize-file', organize('to_file')],
  [
    'organize-file-menu',
    organize('to_file', async page => {
      await page.locator('.file-group input').nth(2).click();
      await page.locator('.file-row .popover-anchor button').nth(2).click();
    }),
  ],
  ['organize-all', organize('all')],
  ['organize-types', organize('all', async page => page.locator('.all-end .btn').click())],
  ['organize-rematch', organize('all', rowMenu(1))],
  ['organize-links', organize('all', rowMenu(2))],
  ['organize-regroup', organize('all', rowMenu(3))],
  [
    'organize-history',
    organize('unmatched', async page => {
      await page.locator('.match-tools .popover-anchor button').first().click();
      await page.locator('.popover .menu-item').first().click();
    }),
  ],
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
    ['home', 'library', 'work', 'organize', 'organize-file', 'settings'].includes(n),
  ).map(([name, go]) => ({
    name: `${name}-light`,
    theme: 'light' as const,
    language: 'zh-TW' as const,
    width: 1600,
    height: 900,
    go,
  })),
  ...ROUTES.filter(([n]) =>
    ['home', 'library', 'work', 'organize', 'organize-file', 'organize-all'].includes(n),
  ).map(([name, go]) => ({
    name: `${name}-phone`,
    theme: 'dark' as const,
    language: 'zh-TW' as const,
    width: 390,
    height: 844,
    go,
  })),
  ...ROUTES.filter(([n]) => ['home', 'work', 'organize', 'organize-file', 'organize-all'].includes(n)).map(
    ([name, go]) => ({
      name: `${name}-en`,
      theme: 'dark' as const,
      language: 'en' as const,
      width: 1280,
      height: 800,
      go,
    }),
  ),
];
