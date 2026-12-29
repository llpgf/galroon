// The demo collection as something a browser can open: shared by the screenshots and the flow tests.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Browser, Page, Route } from '@playwright/test';
import { coverSvg, portraitSvg } from './demo/art.ts';
import { calendarTitles, charactersOf, VOICE_WITH_PHOTO, works } from './demo/catalog.ts';
import { DemoCore } from './demo/core.ts';
import { seed } from './demo/seed.ts';
import { DemoVndb } from './demo/vndb.ts';

/** Runs side by side need a place of their own; the painted covers are shared. */
export const ROOT = process.env.GALROON_UI_ROOT || '/tmp/galroon-ui';
export const ART = '/tmp/galroon-ui/art';
export const ORIGIN = `http://127.0.0.1:${process.env.GALROON_UI_PAGE_PORT || 14921}`;

export async function paint(browser: Browser) {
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
/** What a sync would have found out about most works, down to their Bangumi scores. */
function scoreOnBangumi(state: string) {
  const catalog = new DatabaseSync(join(state, 'library.sqlite'));
  const found = catalog.prepare('SELECT id,original_title name,vndb_id FROM works WHERE vndb_id IS NOT NULL');
  const keep = catalog.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)');
  for (const work of found.all() as { id: string; name: string; vndb_id: string }[]) {
    const n = works.findIndex(demo => demo.id === work.vndb_id);
    if (n % 5 === 4) continue;
    const title = { checked: 1, subject: 700000 + n, name: work.name, name_cn: '' };
    const score = Number((5.8 + ((n * 23) % 31) / 10).toFixed(1));
    keep.run(`bangumi.title.${work.id}`, JSON.stringify({ ...title, score, rank: 60 + ((n * 131) % 4000) }));
  }
  catalog.close();
}
/** As if the collection had grown month by month: this month's batch, last month's, and so on. */
function spreadOverMonths(state: string) {
  const catalog = new DatabaseSync(join(state, 'library.sqlite'));
  const batches = [8, 6, 9, 5, 7];
  const newest = catalog.prepare('SELECT id FROM works ORDER BY rowid DESC').all() as { id: string }[];
  const add = catalog.prepare('UPDATE works SET added_at=? WHERE id=?');
  let at = 0;
  batches.forEach((size, back) => {
    const today = new Date();
    // The days of this month that have been, and the middle of the ones before.
    const day = back ? new Date(today.getFullYear(), today.getMonth() - back, 15, 12) : today;
    for (const work of newest.slice(at, (at += size))) add.run(Math.floor(day.getTime() / 1000), work.id);
  });
  for (const work of newest.slice(at)) add.run(null, work.id);
  catalog.close();
}
export type Stage = { core: DemoCore; stop: () => Promise<void> };
/** A Core of its own with the demo collection, a stand-in VNDB, and the painted covers. */
export async function setStage(browser: Browser, name: string): Promise<Stage> {
  const state = join(ROOT, name, 'state');
  await seed(state, join(ROOT, name, 'NAS/Galgame'));
  scoreOnBangumi(state);
  spreadOverMonths(state);
  await paint(browser);
  const vndb = await new DemoVndb().start();
  const core = await DemoCore.start(state, {
    GALROON_VNDB_API: vndb.url,
    GALROON_BANGUMI_API: vndb.others,
    GALROON_DLSITE_API: 'http://127.0.0.1:9',
    GALROON_STEAM_API: vndb.others,
    GALROON_UPDATE_API: 'http://127.0.0.1:9',
  });
  return {
    core,
    stop: async () => {
      await core.stop();
      await vndb.stop();
    },
  };
}

/** Marks a few characters, voices, staff and studios of the demo collection. Repeating it changes nothing. */
export const FAVOURITES = {
  characters: [0, 1, 4, 6, 9, 12].map(i => charactersOf(works[i])[0].id),
  people: ['s902', 's903', VOICE_WITH_PHOTO, 's951'],
  companies: ['p500', 'p502'],
};
export async function favour(core: DemoCore, ids = Object.values(FAVOURITES).flat()) {
  for (const id of ids) await core.api(`/favourites/${id}`, { favourite: true });
}

/** Answers as if no work had a heart. Every other question about the collection goes to Core. */
export async function noFavouriteWorks(page: Page, core: DemoCore) {
  await page.route(/\/api\/collection\?/, async route => {
    const { pathname, search, searchParams } = new URL(route.request().url());
    const query = JSON.parse(searchParams.get('query') || '{}');
    if (!query.filters?.favorites) return route.fallback();
    const response = await route.fetch({ url: core.session.url + pathname + search });
    await route.fulfill({
      response,
      json: { ...(await response.json()), items: [], next: null, filtered: 0 },
    });
  });
}

/** Points a page at the stage as the desktop app would, with covers served from the painted ones. */
export async function connect(page: Page, core: DemoCore, language: string) {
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
    // An uploaded picture is Core's own.
    if (url.pathname === '/api/artwork' && !url.searchParams.get('url')?.startsWith('local://'))
      return painted(route);
    try {
      await route.fulfill({
        response: await route.fetch({ url: core.session.url + url.pathname + url.search }),
      });
    } catch {
      await route.abort('connectionrefused').catch(() => {});
    }
  });
}
/** Answers a request for a picture with the painted one. */
export function painted(route: Route) {
  const wanted = new URL(route.request().url()).searchParams.get('url') || '';
  // The photograph of a voice is one of the painted portraits.
  const [, kind, id] = wanted.startsWith('https://lain.bgm.tv/')
    ? ['', 'ch', '23']
    : /t\.vndb\.org\/(cv|ch)\/\d+\/(\d+)\.jpg/.exec(wanted) || [];
  const file = join(
    ART,
    Number(id) >= 800000 && Number(id) < 900000 ? `calendar${Number(id) % 100}.jpg` : `${kind}${id}.jpg`,
  );
  return existsSync(file)
    ? route.fulfill({ contentType: 'image/jpeg', body: readFileSync(file) })
    : route.fulfill({ status: 404, body: '{}' });
}
