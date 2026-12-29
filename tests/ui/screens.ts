import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import type { DemoCore } from './demo/core.ts';
import { answer, FAVOURITES as COMPARED, SETTINGS_ROUTES, SYNCED } from './settings-screens.ts';
import { WORK_SCREENS } from './screens.work.ts';
import { ACTIVITY_SCREENS } from './activity.screens.ts';
import { STATS_SCREENS } from './stats.screens.ts';
import { favour, FAVOURITES, noFavouriteWorks } from './stage.ts';

export type Screen = {
  name: string;
  theme: 'dark' | 'light';
  language: 'zh-TW' | 'en' | 'zh-CN' | 'ja';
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
export const work =
  (title: string, then?: (page: Page) => Promise<void>) => async (page: Page, core: DemoCore) => {
    const works = await core.api<{ id: string; title: string }[]>('/works');
    await visit(`#/library/work/${works.find(w => w.title === title)!.id}`)(page);
    await page.waitForTimeout(2500);
    await then?.(page);
  };
/** A work translated into two languages, as Core would answer; no model is asked. */
const TRANSLATED: Record<string, string> = {
  'zh-TW': '天文社最後的夏天，五個人約好在流星雨來臨前，找回一顆被遺忘的星星。',
  'zh-CN': '天文社最后的夏天，五个人约好在流星雨来临前，找回一颗被遗忘的星星。',
  ja: '天文部、最後の夏。五人は流星群が来る前に、忘れられた一つの星を見つけ出そうと約束した。',
  en: 'In the last summer of the astronomy club, five friends promise to find a forgotten star before the meteor shower.',
};
const translated = async (page: Page, core: DemoCore) => {
  const own = await page.evaluate(() => localStorage.getItem('galroon.language') || 'en');
  await page.route(/\/api\/translations\/work\/[^/]+(\?.*)?$/, route => {
    const target_lang = new URL(route.request().url()).searchParams.get('lang') || own;
    return route.fulfill({
      json: {
        configured: true,
        target_language: own,
        languages: [own, own === 'ja' ? 'zh-TW' : 'ja'],
        translation: {
          target_lang,
          translated_text: TRANSLATED[target_lang],
          provider: 'openai',
          model: 'demo',
          stale: false,
        },
      },
    });
  });
  await work('夏空のアステリズム')(page, core);
  await page.locator('.translation-bar').waitFor();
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
type Own = { id: string; name: string; revision: number };
/** A tag's own page. Two characters and a studio have it as well. */
const tag = (then?: (page: Page) => Promise<void>) => async (page: Page, core: DemoCore) => {
  const own = async () => (await core.api<Own[]>('/custom-tags')).find(each => each.name === '年度最愛')!;
  const { id } = await own();
  const { items } = await core.api<{ items: unknown[] }>(`/custom-tags/${id}/entities`);
  await favour(core);
  for (const entity of items.length ? [] : [...FAVOURITES.characters.slice(0, 2), FAVOURITES.companies[0]])
    await core.api(`/entity-tags/${entity}`, {
      tag_id: id,
      revision: (await own()).revision,
      assigned: true,
      request_id: randomUUID(),
    });
  await visit('#/tags/' + id)(page);
  await page.locator('.tag-people .favourite-tile').first().waitFor();
  await then?.(page);
  await page.waitForTimeout(700);
};
/** The tag button of the collection, with one tag taken in and one left out. */
const tagFilter = (then?: (page: Page) => Promise<void>) => async (page: Page) => {
  await visit('#/library')(page);
  await page.locator('.tag-filter > button').click();
  const row = (n: number) => page.locator('.tag-filter-list li').nth(n);
  await row(0).locator('button').first().click();
  await row(1).locator('button').first().click();
  await row(3).locator('button').last().click();
  await then?.(page);
  await page.waitForTimeout(700);
};
/** Four covers chosen: two that share a tag, two without. */
const choosing = (then?: (page: Page) => Promise<void>) => async (page: Page) => {
  await visit('#/library')(page);
  const covers = page.locator('.work-grid .work-card-open');
  await covers.nth(1).click({ button: 'right' });
  for (const n of [0, 3, 4]) await covers.nth(n).click();
  await then?.(page);
  await page.waitForTimeout(400);
};
const press = (keys: string, then?: (page: Page) => Promise<void>) => async (page: Page) => {
  await visit('#/library')(page);
  await page.waitForTimeout(800);
  await page.keyboard.press(keys);
  await then?.(page);
  await page.waitForTimeout(500);
};
/** A stage of Organize, then something on it. */
export const organize = (stage: 'unmatched' | 'to_file' | 'all', then?: (page: Page) => Promise<void>) => {
  return async (page: Page) => {
    await visit('#/organize')(page);
    await page.locator('#stage-' + stage).click();
    await page.waitForTimeout(1200);
    await then?.(page);
  };
};
/** Opens an item of the matching list; on a phone that is what shows it. */
export const inboxItem = (name: string) => async (page: Page) => {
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
  ['library-select', choosing()],
  ['library-remove', choosing(page => page.keyboard.press('Delete'))],
  ['library-progress', choosing(page => page.locator('.selection-progress > button').click())],
  [
    'library-tags',
    choosing(async page => {
      await page.locator('.selection-bar .btn').first().click();
      await page.locator('.pick-row').nth(1).waitFor();
      await page.locator('.pick-row').nth(1).click();
      await page.locator('.sheet input').fill('冬');
      await page.locator('.pick-row').last().click();
    }),
  ],
  ['palette', press('Control+k', async page => page.keyboard.type('夏'))],
  ['palette-files', press('Control+k', async page => page.keyboard.type('CGセーブデータ'))],
  // A work, and something of its name that has no work yet.
  [
    'palette-waiting',
    press('Control+k', async page => {
      await page.keyboard.type('コトリの森');
      await page.getByRole('group', { name: '待配對的檔案' }).waitFor();
    }),
  ],
  [
    'palette-recent',
    async (page, core) => {
      const { library_id, device_id } = core.session;
      const key = `galroon.${library_id || 'unidentified'}.${device_id || 'browser'}.search-history`;
      const words = ['千恋', '佐藤 詩乃', 'Lumière Soft', '櫻之詩'];
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify(words)]);
      await visit('#/library')(page);
      await page.keyboard.press('Control+k');
      await page.locator('.palette-heading .btn').waitFor();
      await page.waitForTimeout(500);
      await page.evaluate(k => localStorage.removeItem(k), key);
    },
  ],
  [
    'palette-online',
    press('Control+k', async page => {
      await page.keyboard.type('聖夜');
      await page.keyboard.press('Shift+Enter');
      await page.locator('.palette-source').first().waitFor();
    }),
  ],
  ['work', work('夏空のアステリズム'), true],
  ['work-translated', translated],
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
  ['library-tag-filter', tagFilter()],
  [
    'library-tag-chips',
    tagFilter(async page => {
      await page.keyboard.press('Escape');
      await page.locator('.tags-match button').last().click();
    }),
  ],
  [
    'library-save-list',
    tagFilter(async page => {
      await page.keyboard.press('Escape');
      await page.locator('.filter-chips .btn').last().click();
      await page.locator('.rule-preview').waitFor();
    }),
  ],
  ['tags', visit('#/tags')],
  ['tag', tag(), true],
  ['tag-to-list', tag(page => page.locator('.tag-to-list > .btn').click())],
  ['tag-menu', tag(page => page.locator('.list-actions .tag-menu > button').click())],
  [
    'tag-works',
    tag(async page => {
      await page.locator('.list-actions .tag-menu > button').click();
      await page.locator('.tag-menu .menu-item').first().click();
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
  [
    'source-remove',
    async page => {
      await visit('#/sources')(page);
      await page.locator('.source-actions .popover-anchor button').first().click();
      await page.locator('.menu-item').last().click();
      await page.locator('.remap-result').waitFor();
    },
  ],
  ['quarantine', visit('#/quarantine')],
  ...SETTINGS_ROUTES,
];
/** Every route in the usual dark window; these also in the light theme, on a phone and in other languages. */
const LIGHT = [
    'settings-assistants',
    'settings-assistant-rights',
    'lists-folders',
    'list-picking',
    'list-picking-covers',
    'home',
    'home-calendar',
    'library',
    'library-select',
    'library-progress',
    'library-tags',
    'library-tag-filter',
    'tags',
    'tag',
    'work',
    'lists',
    'favourites',
    'favourites-synced',
    'favourite-profile',
    'settings-favourites-review',
    'settings-care-clearing',
    'list',
    'side-lists',
    'list-rules',
    'organize',
    'settings',
    'settings-sync-review',
    'settings-backup',
    'entry-signin',
    'organize-file',
  ],
  PHONE = [
    'settings-assistants',
    'settings-assistant-code',
    'settings-assistant-rights',
    'lists-folders',
    'list-picking',
    'list-picking-covers',
    'list-cover',
    'home',
    'home-calendar',
    'library',
    'library-select',
    'library-progress',
    'library-tags',
    'library-tag-filter',
    'tags',
    'tag',
    'tag-to-list',
    'library-tag-chips',
    'work',
    'lists',
    'favourites',
    'favourites-synced',
    'favourites-import',
    'favourites-review',
    'favourite-profile',
    'settings-favourites-review',
    'settings-care-clearing',
    'list',
    'list-covers',
    'list-rules',
    'settings',
    'settings-devices',
    'settings-sync-review',
    'entry-firstrun',
    'organize',
    'organize-file',
    'organize-all',
  ],
  ENGLISH = [
    'settings-assistants',
    'settings-assistant-rights',
    'lists-folders',
    'list-picking',
    'list-picking-covers',
    'list-cover',
    'library-select',
    'library-progress',
    'library-tags',
    'favourites',
    'favourites-synced',
    'favourites-import',
    'settings-favourites',
    'settings-favourites-review',
    'settings-care-clearing',
    'home',
    'work',
    'list',
    'list-smart',
    'list-rules',
    'library-tag-chips',
    'library-save-list',
    'tags',
    'tag',
    'tag-to-list',
    'organize',
    'settings',
    'settings-backup',
    'settings-schedule',
    'settings-sync-review',
    'settings-pair',
    'entry-offline',
    'organize-file',
    'organize-all',
  ],
  /** One of each kind of page, as long labels and unusual breaks show there first. */
  OTHERS = [
    'home',
    'library-filter',
    'library-select',
    'work',
    'work-translated',
    'list-rules',
    'organize',
    'organize-file',
    'tasks',
    'sources',
    'settings',
    'settings-translation',
    'settings-schedule',
    'settings-care',
    'settings-assistant-rights',
    'list-picking-covers',
    'list-menu',
    'favourites-offer',
    'entry-firstrun',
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
/** Everything the bar at the bottom has no place for. */
const more = async (page: Page) => {
  await visit('#/home')(page);
  await page.locator('.side nav .nav-item').last().click();
  await page.waitForTimeout(400);
};
export const SCREENS: Screen[] = [
  ...shots('dark', DARK),
  ...shots('light', { ...DARK, theme: 'light' }, LIGHT),
  ...shots('phone', { ...DARK, width: 390, height: 844 }, PHONE),
  { name: 'more-phone', ...DARK, width: 390, height: 844, go: more },
  { name: 'more-phone-light', ...DARK, theme: 'light', width: 390, height: 844, go: more },
  ...shots('en', { ...DARK, language: 'en', width: 1280, height: 800 }, ENGLISH),
  ...(['zh-CN', 'ja'] as const).flatMap(language => [
    ...shots(language, { ...DARK, language, width: 1280, height: 800 }, OTHERS),
    ...shots(`${language}-phone`, { ...DARK, language, width: 390, height: 844 }, OTHERS),
  ]),
  ...WORK_SCREENS,
  ...ACTIVITY_SCREENS,
  ...STATS_SCREENS,
];
