// Takes the pictures and GIFs of the README and the guides from the demo collection, in both interface languages.
//   node tests/ui/guide-pictures.ts [zh-TW|en] [names…]
// Needs `npx vite build`, the ui_core example (or GALROON_UI_CORE) and, for the GIFs, ffmpeg.
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { preview } from 'vite';
import { works } from './demo/catalog.ts';
import { DemoCore } from './demo/core.ts';
import { DemoVndb } from './demo/vndb.ts';
import { CHINESE, ENGLISH } from './guide-words.ts';
import { drawPointer, Recorder } from './recorder.ts';
import { SCREENS } from './screens.ts';
import { connect, ORIGIN, ROOT, setStage } from './stage.ts';

type Language = 'zh-TW' | 'en';
const [chosen, ...only] = process.argv.slice(2);
const LANGUAGES = (['zh-TW', 'en'] as const).filter(l => !chosen || l === chosen);
const OUT = resolve(import.meta.dirname, '../../docs/images');

/** The file, the screen of screens.ts it shows, and whether it is about the lower part of the page. */
const STILLS: [string, string, number?][] = [
  ['home', 'home'],
  ['calendar', 'home-calendar'],
  ['library', 'library-filter'],
  ['work', 'work'],
  ['voice', 'work-voice-many'],
  ['match', 'organize'],
  ['file', 'organize-file'],
  ['smart-list', 'list-rules'],
  ['favourites', 'favourites'],
  ['stats', 'stats'],
  ['sync', 'settings-sync'],
  ['backup', 'settings-backup'],
  ['devices', 'settings-devices'],
];

/** People have their games on a NAS, not in a temporary folder: paths are shown, and understood, as that. */
async function dress(page: Page, core: DemoCore, language: Language, home: string, shown: string) {
  const real = [`/private${home}`, home].filter((path, i, all) => all.indexOf(path) === i);
  const words = language === 'en' ? ENGLISH : CHINESE;
  await page.route(`${ORIGIN}/api/**`, async route => {
    const request = route.request(),
      { pathname, search } = new URL(request.url());
    if (pathname === '/api/artwork') return route.fallback();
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
      for (const [from, to] of words) body = body.replaceAll(from, to);
      await route.fulfill({ response, body });
    } catch {
      await route.abort('connectionrefused').catch(() => {});
    }
  });
}
async function open(browser: Browser, core: DemoCore, language: Language, home: string, film: boolean) {
  const context = await browser.newContext({
    viewport: film ? { width: 1200, height: 720 } : { width: 1280, height: 800 },
    deviceScaleFactor: film ? 1 : 1.5,
    colorScheme: 'dark',
    locale: language,
    reducedMotion: film ? 'no-preference' : 'reduce',
  });
  const page = await context.newPage();
  // The app runs on Windows, and names its keys accordingly.
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'Win32' }));
  await connect(page, core, language);
  await dress(page, core, language, home, '/volume1');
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
  async search(r, core, language) {
    const { page } = r;
    await ready(page);
    const words = language === 'en' ? 'Garasu no' : '玻璃之城';
    if (language === 'en') {
      // A work matched to VNDB has its romanized title, too. The demo collection leaves it out.
      const sonata = works[1];
      const listed = await core.api<{ id: string; vndb_id: string; revision: number }[]>('/works');
      const { id, revision } = listed.find(work => work.vndb_id === sonata.id)!;
      await core.api(`/works/${id}`, { revision, title: sonata.latin });
    }
    await page.keyboard.press('Control+k');
    // Names in other languages are read in the background.
    for (let i = 0; i < 40; i++) {
      await page.locator('.palette-input input').fill('');
      await page.locator('.palette-input input').fill(words);
      await page.waitForTimeout(1200);
      if (/硝子の街|Garasu/.test((await page.getByRole('option').first().textContent()) || '')) break;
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
    await r.click(page.locator('.inbox-list button', { hasText: '硝子の街' }), 200);
    await r.cut(() => page.locator('.finder-best h3').waitFor());
    await r.rest(500);
    const field = page.locator('.finder-search input');
    await r.click(field, 150);
    await field.press('ControlOrMeta+a');
    await r.type('硝子の街のソナタ', 90);
    await page.keyboard.press('Enter');
    await r.cut(() => page.locator('.finder-best .btn-primary').waitFor({ timeout: 30_000 }));
    await r.rest(700);
    await r.click(page.locator('.finder-best .btn-primary'), 1300);
    await r.click(page.locator('#stage-to_file'), 200);
    await r.cut(() => page.locator('.file-group').first().waitFor());
    await r.rest(500);
    const all = page.locator('.file-all input');
    await r.click(all, 400);
    // Files are read through before they move, so a small work keeps this short.
    const small = page.locator('.file-group', { hasText: 'あの夏、君がいた教室' });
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
    await r.click(page.locator('.facet').first().locator('button:not(header button)').nth(1), 1200);
    await r.click(page.locator('.filter-toggle'), 900);
    await r.click(page.locator('.work-grid .work-card .work-card-open').nth(1), 500);
    await r.cut(() => page.locator('.cast-character').first().waitFor());
    await r.rest(900);
    await r.scroll(260, 700);
    await r.rest(500);
    await r.click(page.locator('.cast-voice button', { hasText: 'Kanzaki' }).first(), 400);
    await r.cut(() => page.waitForLoadState('networkidle'));
    await r.rest(1300);
    await r.scroll(300, 700);
    await r.rest(1200);
  },
};

/** The very first start, on a Core of its own that nobody has used: from the welcome to a filled collection. */
async function start(browser: Browser, language: Language, file: string) {
  const state = join(ROOT, `guide-${language}`, 'fresh'),
    home = join(ROOT, `guide-${language}`, 'NAS');
  rmSync(state, { recursive: true, force: true });
  mkdirSync(state, { recursive: true });
  const vndb = await new DemoVndb().start();
  const core = await DemoCore.start(state, {
    GALROON_VNDB_API: vndb.url,
    GALROON_BANGUMI_API: vndb.others,
    GALROON_DLSITE_API: 'http://127.0.0.1:9',
    GALROON_STEAM_API: vndb.others,
  });
  try {
    const page = await open(browser, core, language, home, true);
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
      await page.locator('.work-grid .work-card').nth(8).waitFor({ timeout: 240_000 });
      await page.waitForTimeout(3000);
    });
    await r.rest(1300);
    await r.scroll(300, 900);
    await r.rest(1000);
    await r.save(file, join(ROOT, 'frames'));
    await page.context().close();
  } finally {
    await core.stop();
    await vndb.stop();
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
    rmSync(join(ROOT, name), { recursive: true, force: true });
    const stage = await setStage(browser, name);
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
        const page = await open(browser, stage.core, language, home, false);
        await ready(page);
        await SCREENS.find(s => s.name === `${screen}-dark`)!.go(page, stage.core);
        await page.waitForLoadState('networkidle').catch(() => {});
        await page.waitForTimeout(1200);
        // Some screens answer for Core themselves, so their words are replaced on the page.
        await page.evaluate(
          words => {
            const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            while (texts.nextNode())
              for (const [from, to] of words)
                if (texts.currentNode.nodeValue!.includes(from))
                  texts.currentNode.nodeValue = texts.currentNode.nodeValue!.replaceAll(from, to);
          },
          language === 'en' ? ENGLISH : CHINESE,
        );
        await page.screenshot({ path: join(out, `${file}.jpg`), type: 'jpeg', quality: 80 });
        await page.context().close();
        console.log(`${language}/${file}.jpg`);
      }
      for (const [file, film] of Object.entries(FILMS).filter(([file]) => wanted(`${file}.gif`))) {
        const page = await open(browser, stage.core, language, home, true);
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
