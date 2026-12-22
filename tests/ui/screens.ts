import type { Page } from '@playwright/test';
import type { DemoCore } from './demo/core.ts';
import { SETTINGS_ROUTES } from './settings-screens.ts';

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
  ['organize', visit('#/organize'), true],
  ['tasks', visit('#/tasks'), true],
  ['sources', visit('#/sources')],
  ['quarantine', visit('#/quarantine')],
  ...SETTINGS_ROUTES,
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
    [
      'home',
      'library',
      'work',
      'organize',
      'settings',
      'settings-sync-review',
      'settings-backup',
      'entry-signin',
    ].includes(n),
  ).map(([name, go]) => ({
    name: `${name}-light`,
    theme: 'light' as const,
    language: 'zh-TW' as const,
    width: 1600,
    height: 900,
    go,
  })),
  ...ROUTES.filter(([n]) =>
    [
      'home',
      'library',
      'work',
      'settings',
      'settings-devices',
      'settings-sync-review',
      'entry-firstrun',
    ].includes(n),
  ).map(([name, go]) => ({
    name: `${name}-phone`,
    theme: 'dark' as const,
    language: 'zh-TW' as const,
    width: 390,
    height: 844,
    go,
  })),
  ...ROUTES.filter(([n]) =>
    [
      'home',
      'work',
      'organize',
      'settings',
      'settings-backup',
      'settings-schedule',
      'settings-sync-review',
      'settings-pair',
      'entry-offline',
    ].includes(n),
  ).map(([name, go]) => ({
    name: `${name}-en`,
    theme: 'dark' as const,
    language: 'en' as const,
    width: 1280,
    height: 800,
    go,
  })),
];
