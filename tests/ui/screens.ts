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
  await visit(`#/library/${works.find(w => w.title === title)!.id}`)(page);
  await page.waitForTimeout(2500);
  await then?.(page);
};
const ROUTES: [string, Screen['go'], boolean?][] = [
  ['home', async () => {}, true],
  ['library', visit('#/library')],
  ['work', work('夏空のアステリズム'), true],
  ['work-bare', work('路地裏ねこ喫茶')],
  ['lists', visit('#/lists')],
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
  ...ROUTES.filter(([n]) => ['home', 'library', 'work', 'organize', 'settings'].includes(n)).map(
    ([name, go]) => ({
      name: `${name}-light`,
      theme: 'light' as const,
      language: 'zh-TW' as const,
      width: 1600,
      height: 900,
      go,
    }),
  ),
  ...ROUTES.filter(([n]) => ['home', 'library', 'work'].includes(n)).map(([name, go]) => ({
    name: `${name}-phone`,
    theme: 'dark' as const,
    language: 'zh-TW' as const,
    width: 390,
    height: 844,
    go,
  })),
  ...ROUTES.filter(([n]) => ['home', 'work', 'organize'].includes(n)).map(([name, go]) => ({
    name: `${name}-en`,
    theme: 'dark' as const,
    language: 'en' as const,
    width: 1280,
    height: 800,
    go,
  })),
];
