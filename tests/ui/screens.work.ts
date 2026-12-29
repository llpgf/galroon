// The lower half of the work page, what is explored from it, and every sheet opened there.
import type { Page } from '@playwright/test';
import type { DemoCore } from './demo/core.ts';
import type { Screen } from './screens.ts';
import { actAsPc } from './pc.ts';

type Go = Screen['go'];
type Then = (page: Page) => Promise<unknown>;
const at =
  (title: string, then?: Then): Go =>
  async (page: Page, core: DemoCore) => {
    const works = await core.api<{ id: string; title: string }[]>('/works');
    await page.evaluate(
      h => {
        location.hash = h;
      },
      `#/library/work/${works.find(w => w.title === title)!.id}`,
    );
    await page.locator('.cast-character, .work-unidentified').first().waitFor();
    await page.waitForTimeout(400);
    await then?.(page);
  };
const ONE = '夏空のアステリズム',
  TWO = '千年桜と狐の嫁入り',
  // A long cast, a crowd of staff and dozens of tags, as a big release has.
  CROWDED = 'ルナティック・ガーデン';
/** The desktop app again, now with folders and copies that work. */
const onPc =
  (title: string, paired: boolean, then: Then): Go =>
  async (page, core) => {
    await actAsPc(page, core, paired);
    await page.reload();
    await page.getByRole('navigation').first().waitFor();
    await at(title, then)(page, core);
  };
/** A computer that several works were copied to, and what happened to some of them since. */
const copies =
  (then?: Then): Go =>
  async (page, core) => {
    const works = await core.api<{ id: string; title: string }[]>('/works');
    const GB = 1024 ** 3;
    const held = [
      { drive: 'D', gb: 3.4, days: 2, changed_names: ['save/slot1.dat', 'save/slot2.dat'] },
      { drive: 'D', gb: 12.8, days: 9 },
      { drive: 'E', gb: 6.1, days: 24 },
      { drive: 'D', gb: 0.9, days: 40 },
      { drive: 'E', gb: 0, days: 71, state: 'gone' as const },
      { drive: 'G', gb: 0, days: 90, state: 'away' as const },
    ].map(({ drive, gb, days, ...rest }, i) => ({
      work: works[i * 3].id,
      title: works[i * 3].title,
      folder: `${drive}:\\Games\\${works[i * 3].title.replace(/[:?]/g, '_')}`,
      bytes: Math.round(gb * GB),
      copied: Math.floor(Date.now() / 1000) - days * 86400,
      ...rest,
    }));
    await actAsPc(page, core, false, held);
    await page.reload();
    await page.getByRole('navigation').first().waitFor();
    await page.locator('nav [data-view="copies"]').click();
    await page.locator('.copies-page .copy-list li').first().waitFor();
    await page.waitForTimeout(400);
    await then?.(page);
  };
const menu = async (page: Page, item: number) => {
  await page.locator('.work-actions .popover-anchor button').last().click();
  await page.locator('.work-actions .menu-item').nth(item).click();
};
const copy = async (page: Page) => {
  await page.locator('.quick-main .btn').nth(1).click();
  await page.locator('.sheet input:not([type])').first().fill('D:\\Games');
};
const files = (page: Page) => page.locator('.quick-files .btn-link').click();

/** Name, how to get there, whether to take the whole page, and the other looks worth keeping an eye on. */
const LOOKS: [string, Go, boolean, ('light' | 'phone' | 'en' | 'wide')[]][] = [
  ['work-editions', at(TWO), true, ['light', 'phone', 'en']],
  ['work-crowded', at(CROWDED), true, ['light', 'phone', 'en', 'wide']],
  [
    'work-file-menu',
    at(ONE, async page => {
      await files(page);
      await page.waitForTimeout(300);
      await page.locator('.part-actions .popover-anchor button').nth(1).click();
    }),
    false,
    [],
  ],
  ['work-compare', at(TWO, page => page.locator('#work-files header .btn').nth(1).click()), false, ['phone']],
  ['work-edition-new', at(TWO, page => page.locator('#work-files header .btn').nth(2).click()), false, []],
  ['work-copy', onPc(ONE, false, copy), false, ['light', 'phone', 'en']],
  [
    'work-copy-running',
    onPc(ONE, false, async page => {
      await copy(page);
      await page.locator('.sheet footer .btn-primary').click();
      await page.locator('.copy-progress').waitFor();
    }),
    false,
    [],
  ],
  [
    'work-copy-done',
    onPc(ONE, false, async page => {
      await copy(page);
      await page.locator('.sheet footer .btn-primary').click();
      await page.evaluate(() => ((window as any).__finishCopy = true));
      await page.locator('.copy-result').waitFor();
    }),
    false,
    [],
  ],
  ['copies', copies(), false, ['light', 'en']],
  [
    'copies-remove',
    copies(page => page.locator('.copies-page .copy-list .btn-icon').first().click()),
    false,
    ['light'],
  ],
  ['copies-empty', onPc(ONE, false, page => page.locator('nav [data-view="copies"]').click()), false, []],
  [
    'work-mapping',
    onPc(ONE, true, async page => {
      await page.locator('.quick-main .btn-primary').click();
      await page.locator('.sheet input').fill('Z:\\Galgame');
    }),
    false,
    ['en'],
  ],
  ['work-edit', at(ONE, page => menu(page, 0)), false, ['light', 'phone', 'en']],
  [
    'work-edit-source',
    at(ONE, async page => {
      await menu(page, 0);
      await page.locator('.source-picker > .btn').nth(1).click();
    }),
    false,
    [],
  ],
  [
    'work-edit-sources',
    at(ONE, async page => {
      await menu(page, 0);
      await page.locator('.sheet .segmented button').nth(1).click();
    }),
    false,
    [],
  ],
  [
    'work-edit-discard',
    at(ONE, async page => {
      await menu(page, 0);
      await page.locator('.metadata-texts input').first().fill('夏空');
      await page.keyboard.press('Escape');
    }),
    false,
    [],
  ],
  [
    'work-remove',
    at(ONE, async page => {
      await page.locator('.work-actions .popover-anchor button').last().click();
      await page.locator('.work-actions .menu-item.danger').click();
    }),
    false,
    [],
  ],
  ['work-grouping', at(ONE, page => menu(page, 2)), false, []],
  [
    'work-relations',
    at(ONE, page => page.locator('#work-related header .btn-icon').click()),
    false,
    ['light'],
  ],
  [
    'work-relations-exact',
    at(ONE, async page => {
      await page.locator('#work-related header .btn-icon').click();
      await page.locator('.sheet footer .btn-quiet').click();
      await page.locator('.sheet footer .btn-primary').click();
    }),
    false,
    [],
  ],
  [
    'work-character',
    at(ONE, page => page.locator('.cast-character strong').first().click()),
    true,
    ['light', 'phone', 'en'],
  ],
  ['work-person', at(ONE, page => page.locator('.credits button').first().click()), true, ['phone']],
  [
    // A voice with a few roles and nothing written about them.
    'work-voice',
    at(CROWDED, page => page.locator('.cast-voice button', { hasText: 'Moriya' }).click()),
    true,
    ['light', 'phone', 'en', 'wide'],
  ],
  [
    // The other way round: a voice with many roles, a photograph, and songs.
    'work-voice-many',
    at(ONE, page => page.locator('.cast-voice button').first().click()),
    true,
    ['light', 'phone', 'wide'],
  ],
  ['work-studio', at(ONE, page => page.locator('.work-facts button').first().click()), true, []],
  ['work-released', at(ONE, page => page.locator('.work-facts button').nth(1).click()), true, []],
  [
    'work-trait',
    at(ONE, async page => {
      await page.locator('.cast-character strong').first().click();
      await page.locator('.trait button').first().click();
    }),
    true,
    [],
  ],
  [
    'work-reference',
    at(ONE, async page => {
      await page.locator('.cast-character strong').first().click();
      await page.locator('.trait button').first().click();
      await page.locator('.discovery .cast-voice button').nth(6).click();
      await page.locator('.reference-work .cast-character').first().waitFor();
    }),
    true,
    ['light', 'phone'],
  ],
];
export const WORK_SCREENS: Screen[] = LOOKS.flatMap(([name, go, full, also]) => [
  { name: `${name}-dark`, theme: 'dark', language: 'zh-TW', width: 1600, height: 900, full, go },
  ...also.map(
    (look): Screen => ({
      name: `${name}-${look}`,
      theme: look === 'light' ? 'light' : 'dark',
      language: look === 'en' ? 'en' : 'zh-TW',
      width: look === 'phone' ? 390 : look === 'en' ? 1280 : look === 'wide' ? 2000 : 1600,
      height: look === 'phone' ? 844 : look === 'en' ? 800 : 900,
      full: full && (look === 'phone' || look === 'wide'),
      go,
    }),
  ),
]);
