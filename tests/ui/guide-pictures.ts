// Takes the pictures and GIFs of the README and the guides in both interface languages, from a demo collection of
// well-known works (demo/known.ts). What VNDB, Bangumi and Steam know about them is asked for on the first run.
//   node tests/ui/guide-pictures.ts [zh-TW|en] [names…]
// Needs `npx vite build`, the ui_core example (or GALROON_UI_CORE) and, for the GIFs, ffmpeg.
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { preview } from 'vite';
import { DemoCore } from './demo/core.ts';
import type { Providers } from './demo/providers.ts';
import { castKnown, providers, setKnownStage, type Language } from './guide-stage.ts';
import { ENGLISH } from './guide-words.ts';
import { drawPointer, Recorder } from './recorder.ts';
import type { Screen } from './screens.ts';
import { connect, ORIGIN, ROOT } from './stage.ts';

const [chosen, ...only] = process.argv.slice(2);
const LANGUAGES = (['zh-TW', 'en'] as const).filter(l => !chosen || l === chosen);
const OUT = resolve(import.meta.dirname, '../../docs/images');

// The screens name works of the collection as soon as they are read, so the real ones have to be there first.
const first = await providers('zh-TW');
const names = await castKnown(first, 'zh-TW');
await first.stop();
const { SCREENS, inboxItem, organize, work } = await import('./screens.ts');
const { PREFERRED } = await import('./settings-screens.ts');
// With Bangumi first, works get their Chinese titles.
const renamed = names.filter(({ japanese, chinese }) => chinese && chinese !== japanese);
Object.assign(PREFERRED, {
  works: renamed.length,
  fields: { title: renamed.length },
  samples: renamed.slice(0, 5).map(({ japanese, chinese }, i) => ({
    id: `w${i}`,
    title: japanese,
    field: 'title',
    before: japanese,
    after: chinese,
  })),
});

/** Words the demo writes itself, as they are replaced on the page. Longer ones come first. */
const words = (language: Language): [string, string][] => {
  const latin = names.map(({ japanese, latin }): [string, string] => [japanese, latin]);
  const all = [...(language === 'en' ? [...latin.filter(([a, b]) => a !== b), ...ENGLISH] : [])];
  return [...all, ['夏空のパレット', 'Summer Pockets'] as [string, string]].sort(
    (a, b) => b[0].length - a[0].length,
  );
};

const VOICE = /Fairouz|ファイルーズ/;
/** The file, and the screen of screens.ts it shows or how to get there. */
const STILLS: [string, string | Screen['go']][] = [
  ['home', 'home'],
  [
    'calendar',
    async (page, core) => {
      await SCREENS.find(s => s.name === 'home-calendar-dark')!.go(page, core);
      const own = page.locator('.release-calendar button[data-owned]').first();
      if (await own.count()) await own.click();
    },
  ],
  ['library', 'library-filter'],
  ['work', work('Summer Pockets')],
  [
    'voice',
    work('Summer Pockets', async page => {
      await page.locator('.cast-voice button', { hasText: VOICE }).first().click();
      await page.waitForTimeout(2500);
    }),
  ],
  ['match', organize('unmatched', inboxItem('9-nine-'))],
  ['file', 'organize-file'],
  ['smart-list', 'list-rules'],
  ['favourites', 'favourites'],
  ['list', 'list'],
  ['tag', 'tag'],
  [
    'online',
    async page => {
      await page.keyboard.press('Control+k');
      await page.keyboard.type('ダンガンロンパ');
      await page.waitForTimeout(600);
      await page.keyboard.press('Shift+Enter');
      await page.locator('.palette-source').first().waitFor();
      await page.waitForTimeout(5000);
      // The answers push the words that were typed out of the window.
      await page.locator('.palette').evaluate(palette => palette.scrollTo(0, 0));
    },
  ],
  ['care', 'settings-care'],
  [
    'sources',
    async (page, core) => {
      await SCREENS.find(s => s.name === 'settings-care-sources-dark')!.go(page, core);
      // The covers above and below arrive late and push the choices away.
      await page.waitForTimeout(3000);
      await page.locator('.care-changes').evaluate(changes => changes.scrollIntoView({ block: 'end' }));
    },
  ],
  [
    'stats',
    async page => {
      await page.evaluate(() => {
        location.hash = '#/stats';
      });
      // The names of people and the scores from VNDB arrive in the background.
      await page.locator('.stats-gem').first().waitFor({ timeout: 60_000 });
      await page.waitForTimeout(8000);
    },
  ],
  ['sync', 'settings-sync'],
  ['backup', 'settings-backup'],
  ['devices', 'settings-devices'],
];

/** Screens that need more room than the others. The picture keeps its size. */
const WIDTHS: Record<string, number> = { library: 1400 };

/** People have their games on a NAS, not in a temporary folder: paths are shown, and understood, as that. */
async function dress(
  page: Page,
  core: DemoCore,
  sites: Providers,
  language: Language,
  home: string,
  shown: string,
) {
  const real = [`/private${home}`, home].filter((path, i, all) => all.indexOf(path) === i);
  const own = language === 'en' ? ENGLISH : [];
  await page.route(`${ORIGIN}/api/**`, async route => {
    const request = route.request(),
      { pathname, search } = new URL(request.url());
    if (pathname === '/api/artwork') {
      const url = new URL(request.url()).searchParams.get('url') || '';
      if (url.startsWith('local://')) return route.fallback();
      return sites.picture(url).then(
        body => route.fulfill({ contentType: 'image/jpeg', body }),
        () => route.fulfill({ status: 404, body: '{}' }),
      );
    }
    const back = (text: string) =>
      text.replaceAll(shown, home).replaceAll(encodeURIComponent(shown), encodeURIComponent(home));
    try {
      // Reading through a large file before it is moved takes longer than the usual limit.
      const response = await route.fetch({
        timeout: 0,
        url: core.session.url + pathname + back(search),
        postData: request.postData() ? back(request.postData()!) : undefined,
      });
      let body = await response.text();
      for (const path of real) body = body.replaceAll(path, shown);
      for (const [from, to] of own) body = body.replaceAll(from, to);
      await route.fulfill({ response, body });
    } catch {
      await route.abort('connectionrefused').catch(() => {});
    }
  });
}
async function open(
  browser: Browser,
  core: DemoCore,
  sites: Providers,
  language: Language,
  home: string,
  film: boolean,
  width = 1280,
) {
  const context = await browser.newContext({
    viewport: film ? { width: 1200, height: 720 } : { width, height: width / 1.6 },
    deviceScaleFactor: film ? 1 : 1920 / width,
    colorScheme: 'dark',
    locale: language,
    reducedMotion: film ? 'no-preference' : 'reduce',
  });
  const page = await context.newPage();
  // The app runs on Windows, and names its keys accordingly.
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'Win32' }));
  await connect(page, core, language);
  await dress(page, core, sites, language, home, '/volume1');
  if (film) await drawPointer(page);
  return page;
}
const ready = async (page: Page, hash = '') => {
  await page.goto(`${ORIGIN}/${hash}`);
  await page.getByRole('navigation').first().waitFor();
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(900);
};
const quiet = async (core: DemoCore) => {
  for (let i = 0; i < 400; i++) {
    const { items } = await core.api<{ items: { kind: string; state: string }[] }>('/jobs?paged=true');
    if (!items.some(j => j.kind !== 'artwork' && ['queued', 'running'].includes(j.state))) return;
    await new Promise(done => setTimeout(done, 300));
  }
};

type Film = (r: Recorder, core: DemoCore, language: Language) => Promise<void>;
const FILMS: Record<string, Film> = {
  // From anywhere to the page of a work, by the name it has in another language.
  async search(r, _core, language) {
    const { page } = r;
    await ready(page);
    const words = language === 'en' ? 'Witch on the' : '魔法使之夜';
    await page.keyboard.press('Control+k');
    // Names in other languages are read in the background.
    for (let i = 0; i < 40; i++) {
      await page.locator('.palette-input input').fill('');
      await page.locator('.palette-input input').fill(words);
      await page.waitForTimeout(1200);
      if (/魔法使いの夜|Mahoutsukai/.test((await page.getByRole('option').first().textContent()) || ''))
        break;
    }
    await ready(page);
    r.roll();
    await r.rest(700);
    await r.key('Control+k', 'Ctrl K', 300);
    await r.type(words, language === 'en' ? 90 : 230);
    await r.rest(1100);
    await r.key('Enter', 'Enter', 1400);
    await r.point(page.locator('.quick-main .btn').first());
    await r.rest(900);
    await r.scroll(620, 1300);
    await r.rest(1300);
  },
  // A folder nobody recognised gets its work, then everything matched is filed, and taken back.
  async organize(r) {
    const { page } = r;
    await ready(page, '#/organize');
    await page.locator('.inbox-list button').first().waitFor();
    r.roll();
    await r.rest(500);
    await r.click(page.locator('.inbox-list button', { hasText: '9-nine-' }), 200);
    await r.cut(() => page.locator('.finder-best h3').waitFor());
    await r.rest(1200);
    await r.scroll(200, 500);
    await r.rest(400);
    await r.click(page.locator('.finder li', { hasText: 'ゆきいろ' }).locator('button').last(), 1300);
    await r.click(page.locator('#stage-to_file'), 200);
    await r.cut(() => page.locator('.file-group').first().waitFor());
    await r.rest(500);
    const all = page.locator('.file-all input');
    await r.click(all, 400);
    // Files are read through before they move, so a small work keeps this short.
    const small = page.locator('.file-group', { hasText: 'ATRI' });
    // The dock covers the lower end of the page.
    await small.evaluate(group => group.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await r.rest(700);
    await r.click(small.locator('input[type=checkbox]').first(), 500);
    const into = page.locator('.file-destination input');
    if (await into.count()) {
      await r.click(into, 150);
      await r.type('/volume1/Visual Novels', 45);
    }
    await r.rest(400);
    await r.click(page.locator('.file-dock .btn-primary'), 100);
    await r.cut(() => page.locator('.file-report').waitFor({ timeout: 240_000 }));
    await r.rest(1800);
    const undo = page.locator('.file-dock button, .file-stage button', { hasText: /復原上一批|Undo last/ });
    await r.click(undo.first(), 100);
    await r.cut(() => page.locator('.file-report', { hasText: /移回|back/ }).waitFor({ timeout: 240_000 }));
    await r.rest(1500);
  },
  // From a filtered collection to a work, a voice, and everything else she did.
  async browse(r) {
    const { page } = r;
    await ready(page, '#/library');
    r.roll();
    await r.rest(500);
    await r.click(page.locator('.filter-toggle'), 700);
    await r.click(page.locator('.facet').first().locator('button:not(header button)').nth(0), 1200);
    await r.click(page.locator('.filter-toggle'), 900);
    const card = page.locator('.work-grid .work-card', { hasText: 'Summer Pockets' });
    await r.click(card.locator('.work-card-open'), 500);
    await r.cut(() => page.locator('.cast-character').first().waitFor());
    await r.rest(900);
    await r.scroll(260, 700);
    await r.rest(500);
    await r.click(page.locator('.cast-voice button', { hasText: VOICE }).first(), 400);
    await r.cut(() => page.waitForLoadState('networkidle'));
    await r.rest(1300);
    await r.scroll(300, 700);
    await r.rest(1200);
  },
  // Several covers get a tag in one go, and the tag has a page of its own.
  async tags(r, _core, language) {
    const { page } = r;
    const words = language === 'en' ? 'Winter nights' : '冬夜讀物';
    await ready(page, '#/library');
    const covers = page.locator('.work-grid .work-card-open');
    r.roll();
    await r.rest(600);
    await r.point(covers.nth(1));
    await covers.nth(1).click({ button: 'right' });
    await r.rest(700);
    for (const n of [2, 3]) await r.click(covers.nth(n), 350);
    await r.rest(400);
    await r.click(page.locator('.selection-bar .btn').first(), 300);
    await r.cut(() => page.locator('.pick-row').first().waitFor());
    await r.rest(500);
    await r.click(page.locator('dialog.sheet[open] input').first(), 150);
    await r.type(words, language === 'en' ? 70 : 200);
    await r.rest(400);
    await page.keyboard.press('Enter');
    await r.rest(800);
    await r.click(page.locator('dialog.sheet[open] .btn-primary'), 200);
    await r.cut(() => page.locator('.toast').waitFor());
    await r.rest(1500);
    await page.keyboard.press('Escape');
    await r.rest(500);
    await r.click(page.locator('.nav-item[data-view="tags"]'), 300);
    const own = page
      .locator('main')
      .getByRole('link', { name: words })
      .or(page.locator('main').getByRole('button', { name: words }))
      .first();
    await r.cut(() => own.waitFor());
    await r.rest(900);
    await r.click(own, 300);
    await r.cut(() => page.waitForLoadState('networkidle'));
    await r.rest(1800);
  },
};

/** The very first start, on a Core of its own that nobody has used: from the welcome to a filled collection. */
async function start(browser: Browser, language: Language, file: string) {
  const state = join(ROOT, `guide-${language}`, 'fresh'),
    home = join(ROOT, `guide-${language}`, 'NAS');
  rmSync(state, { recursive: true, force: true });
  mkdirSync(state, { recursive: true });
  const sites = await providers(language);
  const core = await DemoCore.start(state, sites.env);
  try {
    const page = await open(browser, core, sites, language, home, true);
    // The folder dialog belongs to the system, so it only answers.
    await page.addInitScript(() => {
      const shell = (window as any).__TAURI_INTERNALS__,
        before = shell.invoke;
      shell.invoke = async (command: string, args: unknown) => {
        if (command === 'plugin:dialog|open') return '/volume1/Galgame';
        return before(command, args);
      };
    });
    await page.goto(ORIGIN);
    await page.locator('.entry-options').waitFor();
    await page.waitForTimeout(700);
    const r = await Recorder.on(page);
    r.roll();
    await r.rest(1100);
    await r.click(page.locator('.entry-options > button').first(), 1200);
    await r.click(page.locator('.entry-actions .btn-quiet'), 1000);
    await r.click(page.locator('.entry-inline .btn'), 900);
    await r.click(page.locator('.entry-actions .btn-primary'), 300);
    await r.cut(async () => {
      await page.getByRole('navigation').first().waitFor();
      await page.waitForTimeout(800);
    });
    await r.rest(1300);
    await r.click(page.locator('.nav-item[data-view="library"]'), 1200);
    await r.cut(async () => {
      // The scan is followed by matching, one folder after the other. A page of works is enough to see.
      await page
        .locator('.work-grid .work-card')
        .nth(8)
        .waitFor({ timeout: 240_000 })
        .catch(async problem => {
          await page.screenshot({ path: join(ROOT, 'start-failed.png') });
          throw problem;
        });
      await page.waitForTimeout(3000);
    });
    await r.rest(1300);
    await r.scroll(300, 900);
    await r.rest(1000);
    await r.save(file, join(ROOT, 'frames'));
    await page.context().close();
  } finally {
    await core.stop();
    await sites.stop();
  }
}

const wanted = (name: string) => !only.length || only.includes(name);
const site = await preview({
  preview: { host: '127.0.0.1', port: Number(new URL(ORIGIN).port), strictPort: true },
});
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const language of LANGUAGES) {
    const out = join(OUT, language);
    mkdirSync(out, { recursive: true });
    const name = `guide-${language}`,
      home = join(ROOT, name, 'NAS');
    const stage = await setKnownStage(name, language);
    mkdirSync(join(home, 'Visual Novels'), { recursive: true });
    try {
      const { library } = await stage.core.api<{ library: { revision: number } }>('/context');
      await stage.core.api('/context', {
        name: language === 'en' ? 'My collection' : '我的收藏',
        revision: library.revision,
      });
      await stage.core.api('/matching/start', {});
      await quiet(stage.core);
      for (const [file, screen] of STILLS.filter(([file]) => wanted(file))) {
        const page = await open(browser, stage.core, stage.sites, language, home, false, WIDTHS[file]);
        await ready(page);
        const go = typeof screen === 'string' ? SCREENS.find(s => s.name === `${screen}-dark`)!.go : screen;
        await go(page, stage.core);
        await page.waitForLoadState('networkidle').catch(() => {});
        await stage.sites.settled();
        await page.waitForTimeout(1200);
        // Some screens answer for Core themselves, so their words are replaced on the page.
        await page.evaluate(words => {
          const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          while (texts.nextNode())
            for (const [from, to] of words)
              if (texts.currentNode.nodeValue!.includes(from))
                texts.currentNode.nodeValue = texts.currentNode.nodeValue!.replaceAll(from, to);
        }, words(language));
        await page.screenshot({ path: join(out, `${file}.jpg`), type: 'jpeg', quality: 80 });
        await page.context().close();
        console.log(`${language}/${file}.jpg`);
      }
      for (const [file, film] of Object.entries(FILMS).filter(([file]) => wanted(`${file}.gif`))) {
        const page = await open(browser, stage.core, stage.sites, language, home, true);
        const recorder = await Recorder.on(page);
        await film(recorder, stage.core, language).catch(async problem => {
          await page.screenshot({ path: join(ROOT, `${file}-failed.png`) });
          throw problem;
        });
        await recorder.save(join(out, `${file}.gif`), join(ROOT, 'frames'));
        const slow = await page.getByText('Core took too long').count();
        if (slow) throw new Error(`${file}.gif shows that Core was too slow. Take it again.`);
        await page.context().close();
        console.log(`${language}/${file}.gif`);
      }
    } finally {
      await stage.stop();
    }
    if (wanted('start.gif')) {
      await start(browser, language, join(out, 'start.gif'));
      console.log(`${language}/start.gif`);
    }
  }
} finally {
  await browser.close();
  await site.close();
}
