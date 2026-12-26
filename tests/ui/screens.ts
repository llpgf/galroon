import type { Page } from '@playwright/test';
import type { DemoCore } from './demo/core.ts';
import { answer, FAVOURITES as COMPARED, SETTINGS_ROUTES, SYNCED } from './settings-screens.ts';
import { WORK_SCREENS } from './screens.work.ts';
import { ACTIVITY_SCREENS } from './activity.screens.ts';
import { favour, FAVOURITES, noFavouriteWorks } from './stage.ts';

export type Screen = {
  name: string;
  theme: 'dark' | 'light';
  language: 'zh-TW' | 'en';
  width: number;
  height: number;
  full?: boolean;
  go: (page: Page, core: DemoCore) => Promise<void>;
};

export const visit = (hash: string) => async (page: Page) => {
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
/** The lists with two of them in a folder, as Core would answer; the demo itself stays as it is. */
const foldered = (then?: (page: Page) => Promise<void>) => async (page: Page, core: DemoCore) => {
  await page.route('**/api/list-shelf?*', async route => {
    const { pathname, search } = new URL(route.request().url());
    const answer = await (await route.fetch({ url: core.session.url + pathname + search })).json();
    for (const own of answer.lists) {
      if (own.name === '音樂神作' || own.name === '今年想玩的') own.folder_id = 'demo';
      own.modified = own.name === '等特價' ? null : Date.now() / 1000 - own.name.length * 30_000;
    }
    answer.folders = [
      { id: 'demo', name: '這個夏天' },
      { id: 'empty', name: '寫評論用' },
    ];
    await route.fulfill({ json: answer });
  });
  await page.reload();
  await visit('#/lists')(page);
  await page.waitForTimeout(900);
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
/** The other pictures share this Core and its favourites, so the empty answers are given in the page. */
const favouritesEmpty = (sync: object) => async (page: Page, core: DemoCore) => {
  await page.route(/\/api\/favourites$/, route => route.fulfill({ json: { items: [] } }));
  await answer(page, '/bangumi/favourites', sync);
  await noFavouriteWorks(page, core);
  await visit('#/favourites')(page);
  await page.locator('.empty-state').waitFor();
};
const favouritesSynced = (sync: object) => async (page: Page, core: DemoCore) => {
  await favour(core);
  await answer(page, '/bangumi/favourites', sync);
  await visit('#/favourites')(page);
  await page.locator('.favourite-tile').first().waitFor();
};
const ROUTES: [string, Screen['go'], boolean?][] = [
  ['home', async () => {}, true],
  [
    'home-calendar',
    async page => {
      const calendar = page.locator('.release-calendar');
      await calendar.locator('.release-toggle').click();
      await page.waitForLoadState('networkidle');
      await calendar.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().top - 72));
      await page.waitForTimeout(600);
    },
  ],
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
  [
    'palette-online',
    press('Control+k', async page => {
      await page.keyboard.type('聖夜');
      await page.keyboard.press('Shift+Enter');
      await page.locator('.palette-source').first().waitFor();
    }),
  ],
  ['work', work('夏空のアステリズム'), true],
  ['work-bare', work('路地裏ねこ喫茶')],
  ['lists', visit('#/lists')],
  [
    'lists-new',
    async page => {
      await visit('#/lists')(page);
      await page.locator('main .new-list .btn').click();
    },
  ],
  [
    'lists-menu',
    async page => {
      await visit('#/lists')(page);
      await page.locator('.list-tiles > li').nth(1).hover();
      await page.locator('.list-tile-menu .btn-icon').nth(1).click();
    },
  ],
  ['lists-folders', foldered(), true],
  [
    'lists-file',
    foldered(async page => {
      await page.locator('.list-tiles > li').nth(1).hover();
      await page.locator('.list-tile-menu .btn-icon').nth(1).click();
      await page.locator('.list-tile-menu .menu-item').nth(3).click();
    }),
  ],
  [
    'side-lists',
    list('音樂神作', async page => {
      await page.locator('.side-lists .btn-icon').last().click();
      await page.locator('.side-lists .menu-item').last().click();
      await page.waitForTimeout(600);
    }),
  ],
  [
    'side-rail',
    list('音樂神作', async page => {
      await page.locator('.side').hover();
      await page.locator('.side-toggle').click();
    }),
  ],
  ['list', list('夏天要玩的')],
  [
    'list-covers',
    list('夏天要玩的', async page => page.locator('.list-body .list-toolbar [role="radio"]').last().click()),
  ],
  [
    'list-sorted',
    list('夏天要玩的', async page => {
      await page.locator('.list-columns .col-year button').click();
      await page.locator('.list-body .list-toolbar .popover-anchor button').first().click();
    }),
  ],
  [
    'list-picking',
    list('夏天要玩的', async page => {
      await page.locator('.list-row').nth(1).click({ button: 'right' });
      await page.locator('.list-row').nth(2).click();
    }),
  ],
  [
    'list-picking-covers',
    list('夏天要玩的', async page => {
      await page.locator('.list-body .list-toolbar [role="radio"]').last().click();
      await page.locator('.list-entry').nth(1).click({ button: 'right' });
      await page.locator('.list-entry').nth(2).click();
      await page.locator('.list-picked .popover-anchor button').first().click();
    }),
  ],
  ['list-menu', list('夏天要玩的', async page => page.locator('.list-actions .btn-icon').click())],
  [
    'list-cover',
    list('夏天要玩的', async page => {
      await page.locator('.list-actions .btn-icon').click();
      await page.locator('.list-actions .menu-item').nth(1).click();
    }),
  ],
  [
    'list-entry',
    list('等特價', async page => {
      await page.locator('.list-row').nth(1).hover();
      await page.locator('.list-row').nth(1).locator('.list-entry-menu button').first().click();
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
  [
    'favourites',
    async (page, core) => {
      await favour(core);
      await visit('#/favourites')(page);
      await page.locator('.favourite-tile').first().waitFor();
    },
    true,
  ],
  ['favourites-empty', favouritesEmpty({ connected: false, enabled: false })],
  ['favourites-import', favouritesEmpty({ connected: true, enabled: false })],
  ['favourites-synced', favouritesSynced(SYNCED), true],
  ['favourites-review', favouritesSynced(COMPARED)],
  ['favourites-offer', favouritesSynced({ connected: true, enabled: false })],
  [
    'favourite-profile',
    async (page, core) => {
      await favour(core);
      await visit('#/favourites/' + FAVOURITES.characters[0])(page);
      await page.locator('.profile-head .favorite-toggle[aria-pressed="true"]').waitFor();
      await page.waitForTimeout(1500);
    },
  ],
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
  ...SETTINGS_ROUTES,
];
/** Every route in the usual dark window; these also in the light theme, on a phone and in English. */
const LIGHT = [
    'lists-folders',
    'list-picking',
    'list-picking-covers',
    'home',
    'home-calendar',
    'library',
    'work',
    'lists',
    'favourites',
    'favourites-synced',
    'favourite-profile',
    'settings-favourites-review',
    'list',
    'side-lists',
    'list-rules',
    'stats',
    'organize',
    'settings',
    'settings-sync-review',
    'settings-backup',
    'entry-signin',
    'organize-file',
  ],
  PHONE = [
    'lists-folders',
    'list-picking',
    'list-picking-covers',
    'list-cover',
    'home',
    'home-calendar',
    'library',
    'work',
    'lists',
    'favourites',
    'favourites-synced',
    'favourites-import',
    'favourites-review',
    'favourite-profile',
    'settings-favourites-review',
    'list',
    'list-covers',
    'list-rules',
    'stats',
    'settings',
    'settings-devices',
    'settings-sync-review',
    'entry-firstrun',
    'organize',
    'organize-file',
    'organize-all',
  ],
  ENGLISH = [
    'lists-folders',
    'list-picking',
    'list-picking-covers',
    'list-cover',
    'favourites',
    'favourites-synced',
    'favourites-import',
    'settings-favourites',
    'settings-favourites-review',
    'home',
    'work',
    'list',
    'list-smart',
    'list-rules',
    'stats',
    'tags',
    'organize',
    'settings',
    'settings-backup',
    'settings-schedule',
    'settings-sync-review',
    'settings-pair',
    'entry-offline',
    'organize-file',
    'organize-all',
  ];
type Look = Omit<Screen, 'name' | 'go' | 'full'>;
const DARK: Look = { theme: 'dark', language: 'zh-TW', width: 1600, height: 900 };
const shots = (suffix: string, look: Look, names?: string[]): Screen[] =>
  ROUTES.filter(([name]) => !names || names.includes(name)).map(([name, go, full]) => ({
    name: `${name}-${suffix}`,
    ...look,
    full: names ? false : full,
    go,
  }));
export const SCREENS: Screen[] = [
  ...shots('dark', DARK),
  ...shots('light', { ...DARK, theme: 'light' }, LIGHT),
  ...shots('phone', { ...DARK, width: 390, height: 844 }, PHONE),
  ...shots('en', { ...DARK, language: 'en', width: 1280, height: 800 }, ENGLISH),
  ...WORK_SCREENS,
  ...ACTIVITY_SCREENS,
];
