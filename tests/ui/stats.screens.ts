// The statistics in the states that look different: untouched, narrowed, compared with either site, on an older Core.
import type { Page } from '@playwright/test';
import type { DemoCore } from './demo/core.ts';
import type { Screen } from './screens.ts';
import { favour } from './stage.ts';

const open = (then?: (page: Page) => Promise<void>) => async (page: Page, core: DemoCore) => {
  await favour(core);
  await page.evaluate(() => {
    location.hash = '#/stats';
  });
  await page.locator('.stats').waitFor();
  // The names of people and the scores from VNDB arrive in the background.
  await page.locator('.stats-gem').first().waitFor({ timeout: 20_000 });
  await page.locator('.stats-groups h4').nth(4).waitFor({ timeout: 60_000 });
  await then?.(page);
};
const settled = (page: Page) => page.locator('.stats-body:not([data-waiting])').waitFor();
const narrowed = open(async page => {
  await page
    .locator('.stats-section', { has: page.locator('#stats-years') })
    .locator('.segmented button')
    .last()
    .click();
  await page.locator('.stats-legend button', { has: page.locator('[data-status="completed"]') }).click();
  await settled(page);
  await page.locator('.stats-columns [aria-label^="2018"]').click();
  await settled(page);
  await page.locator('.stats-tabs button').nth(2).click();
  await page.locator('.stats-columns [aria-label^="2019"] .stats-plot').hover();
});
const compared = open(async page => {
  await page.locator('.stats-scope .segmented button').last().click();
  await page
    .locator('.stats-section', { has: page.locator('#stats-ratings') })
    .locator('.segmented button')
    .last()
    .click();
  await page.locator('.stats-tabs button').nth(1).click();
  await page.locator('.stats-table thead [data-column="bytes"] button').click();
  const dot = page.locator('.stats-scatter i').first();
  await dot.scrollIntoViewIfNeeded();
  await dot.hover();
});
/** Up to 0.6.6 Core has no statistics of its own; the page then shows what the collection page knows. */
const older = async (page: Page) => {
  await page.route(/\/api\/statistics\?/, route => route.fulfill({ status: 404, json: { error: '' } }));
  await page.evaluate(() => {
    location.hash = '#/stats';
  });
  await page.locator('.stats').waitFor();
};
const LOOKS = {
  dark: { theme: 'dark', language: 'zh-TW', width: 1600, height: 900 },
  light: { theme: 'light', language: 'zh-TW', width: 1600, height: 900 },
  phone: { theme: 'dark', language: 'zh-TW', width: 390, height: 844 },
  en: { theme: 'dark', language: 'en', width: 1280, height: 800 },
} as const;
const shot = (name: string, look: keyof typeof LOOKS, go: Screen['go']): Screen => ({
  name: `${name}-${look}`,
  ...LOOKS[look],
  full: true,
  go,
});
export const STATS_SCREENS: Screen[] = [
  shot('stats', 'dark', open()),
  shot('stats', 'light', open()),
  shot('stats', 'phone', open()),
  shot('stats', 'en', open()),
  shot('stats-narrowed', 'dark', narrowed),
  shot('stats-narrowed', 'phone', narrowed),
  shot('stats-compared', 'light', compared),
  shot('stats-older', 'en', older),
];
