// Photographs every main screen of the demo collection. The pictures are the review evidence for UI changes;
// the assertions only guard against blank, broken or horizontally scrolling pages.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { coverSvg, portraitSvg } from './demo/art.ts';
import { calendarTitles, charactersOf, works } from './demo/catalog.ts';
import { DemoCore } from './demo/core.ts';
import { seed } from './demo/seed.ts';
import { DemoVndb } from './demo/vndb.ts';
import { SCREENS } from './screens.ts';

const STATE = process.env.GALROON_UI_STATE || '/tmp/galroon-ui/state';
const LIBRARY = process.env.GALROON_UI_LIBRARY || '/tmp/galroon-ui/NAS/Galgame';
const ART = '/tmp/galroon-ui/art';
const OUT = process.env.GALROON_UI_OUT || 'test-output/ui';
const ORIGIN = 'http://127.0.0.1:14921';
let core: DemoCore, vndb: DemoVndb;

async function paint(browser: Browser) {
  mkdirSync(ART, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 500, height: 700 } });
  const draw = async (name: string, svg: string, width: number, height: number) => {
    const file = join(ART, name);
    if (existsSync(file)) return;
    await page.setContent(`<body style="margin:0">${svg}</body>`);
    writeFileSync(
      file,
      await page.screenshot({ type: 'jpeg', quality: 86, clip: { x: 0, y: 0, width, height } }),
    );
  };
  for (const work of works.filter(w => !w.bare)) {
    await draw(`cv${work.id.slice(1)}.jpg`, coverSvg(work), 500, 700);
    for (const c of charactersOf(work))
      await draw(`ch${c.id.slice(1)}.jpg`, portraitSvg(c.id, c.hair), 300, 420);
  }
  for (const [i, title] of calendarTitles.entries())
    await draw(
      `calendar${i}.jpg`,
      coverSvg({
        id: `v${77 + i * 13}`,
        title,
        latin: '',
        studio: works[(i * 3) % 36].studio,
        scene: works[(i * 5) % 36].scene,
        hue: (i * 47) % 360,
      }),
      500,
      700,
    );
  await page.close();
}
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  await seed(STATE, LIBRARY);
  await paint(browser);
  vndb = await new DemoVndb().start();
  core = await DemoCore.start(STATE, {
    GALROON_VNDB_API: vndb.url,
    GALROON_DLSITE_API: 'http://127.0.0.1:9',
    GALROON_STEAM_API: 'http://127.0.0.1:9',
  });
});
test.afterAll(async () => {
  await core?.stop();
  await vndb?.stop();
});

async function connect(page: Page, language: string) {
  await page.addInitScript(
    ({ session, language }) => {
      localStorage.setItem('galroon.language', language);
      (window as any).isTauri = true;
      (window as any).__TAURI_INTERNALS__ = {
        invoke: async (c: string) => {
          if (c === 'core_session') return session;
          throw new Error('Unavailable: ' + c);
        },
      };
    },
    { session: { ...core.session, url: ORIGIN }, language },
  );
  await page.route(`${ORIGIN}/api/**`, async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/artwork') {
      const [, kind, id] =
        /t\.vndb\.org\/(cv|ch)\/\d+\/(\d+)\.jpg/.exec(url.searchParams.get('url') || '') || [];
      const file = join(
        ART,
        Number(id) >= 800000 && Number(id) < 900000 ? `calendar${Number(id) % 100}.jpg` : `${kind}${id}.jpg`,
      );
      return existsSync(file)
        ? route.fulfill({ contentType: 'image/jpeg', body: readFileSync(file) })
        : route.fulfill({ status: 404, body: '{}' });
    }
    try {
      await route.fulfill({
        response: await route.fetch({ url: core.session.url + url.pathname + url.search }),
      });
    } catch {
      await route.abort('connectionrefused').catch(() => {});
    }
  });
}

for (const shot of SCREENS) {
  test(shot.name, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: shot.width, height: shot.height },
      colorScheme: shot.theme,
      locale: shot.language,
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await connect(page, shot.language);
    await page.goto(ORIGIN + '/');
    await page.getByRole('navigation').first().waitFor();
    await shot.go(page, core);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(900);
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({
      path: join(OUT, `${shot.name}.jpg`),
      type: 'jpeg',
      quality: 82,
      fullPage: shot.full,
    });
    expect(errors).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, 'page scrolls sideways').toBeLessThanOrEqual(1);
    await context.close();
  });
}
