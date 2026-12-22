// Runs a test build beside the released Galroon on a real Windows, the way a person would, and checks that nothing of
// the released one changes: its program, its data, its credentials, its files and its backups.
// Run on a throwaway Windows only: node tests/windows/beside.ts <released installer> <test installer> <pictures folder>
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { chromium, expect, type Page } from '@playwright/test';

const [released, trial, out] = process.argv.slice(2);
const LOCAL = process.env.LOCALAPPDATA!;
const REAL = { app: join(LOCAL, 'Galroon'), data: join(LOCAL, 'app.galroon.desktop') };
const TEST = { app: join(LOCAL, 'Galroon Test'), data: join(LOCAL, 'app.galroon.desktop.test') };
const NAS = 'C:\\NAS\\Galgame';
const BACKUPS = 'C:\\Backups';
mkdirSync(out, { recursive: true });

const say = (text: string) => console.log(`\n── ${text}`);
const shot = (page: Page, name: string) =>
  page.screenshot({ path: join(out, `${name}.jpg`), type: 'jpeg', quality: 85 });
/** The whole desktop, for what the page cannot see: window titles and icons. */
function desktop(name: string) {
  const script = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${join(out, name)}.png')`;
  spawnSync('powershell', ['-NoProfile', '-Command', script], { stdio: 'inherit' });
}
function program(folder: string) {
  const name = readdirSync(folder).find(
    f => f.endsWith('.exe') && !/^(galroon-core|galroon-mcp|uninstall)\.exe$/i.test(f),
  );
  if (!name) throw new Error(`No program in ${folder}: ${readdirSync(folder)}`);
  return join(folder, name);
}
/** Keep a file, or the first one in a folder, open the way a program that is using it does. */
async function hold(path: string) {
  const file = statSync(path).isDirectory()
    ? join(
        path,
        readdirSync(path, { recursive: true, withFileTypes: true })
          .filter(e => e.isFile())
          .map(e => join(e.parentPath, e.name).slice(path.length + 1))
          .sort()[0],
      )
    : path;
  const script = `$f=[IO.File]::Open('${file.replace(/'/g, "''")}','Open','Read','None'); 'held'; Start-Sleep 300; $f.Close()`;
  const holder = spawn('powershell', ['-NoProfile', '-Command', script], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((done, fail) => {
    holder.stdout.on('data', () => done());
    holder.on('exit', () => fail(new Error(`Could not hold ${file}`)));
  });
  holder.removeAllListeners('exit');
  return holder;
}
/** Start the app as from its shortcut, and look into its window. */
async function start(exe: string, port: number) {
  // The policy, because WebView2 ignores the environment variable in an elevated session, which a runner is.
  execFileSync('reg', [
    ...['add', 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments'],
    ...['/v', basename(exe), '/d', `--remote-debugging-port=${port}`, '/f'],
  ]);
  const app = spawn(exe, [], { detached: true, stdio: 'ignore' });
  app.unref();
  for (let i = 0; ; i++) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const page = browser.contexts()[0].pages()[0];
      if (!page) throw new Error('No window yet');
      page.setDefaultTimeout(30_000);
      await page.waitForURL(url => /^(https?|tauri):$/.test(url.protocol));
      await page.getByRole('heading').first().waitFor();
      return { browser, page };
    } catch (e) {
      if (i > 60) {
        desktop(`windows-no-window-${port}`);
        const list =
          "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'webview|galroon' } | ForEach-Object { $_.Name + ' ' + $_.CommandLine }";
        spawnSync('powershell', ['-NoProfile', '-Command', list], { stdio: 'inherit' });
        throw e;
      }
      await new Promise(r => setTimeout(r, 1000));
    }
  }
}
const invoke = <T>(page: Page, command: string, args: object = {}) =>
  page.evaluate(([c, a]) => (window as any).__TAURI_INTERNALS__.invoke(c, a), [
    command,
    args,
  ] as const) as Promise<T>;
type Session = {
  url: string;
  token: string;
  library_id: string;
  device_id: string;
  instance_id: string;
  pid: number;
};
async function ask(s: Session, path: string, body?: unknown, method = body ? 'POST' : 'GET') {
  const response = await fetch(`${s.url}/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${s.token}`,
      'X-Galroon-Library': s.library_id,
      'X-Galroon-Device': s.device_id,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}
async function api(s: Session, path: string, body?: unknown) {
  const { status, body: answer } = await ask(s, path, body);
  if (status >= 400) throw new Error(`${path} answered ${status}: ${JSON.stringify(answer)}`);
  return answer;
}
async function settled(s: Session) {
  await expect
    .poll(
      async () =>
        (await api(s, '/jobs?paged=true')).items.filter(
          (j: { kind: string; state: string }) =>
            j.kind === 'scan' && ['queued', 'running', 'pausing', 'cancelling'].includes(j.state),
        ).length,
      { timeout: 120_000 },
    )
    .toBe(0);
}
/** Everything that belongs to the released app and to the person, in a form that shows any change. */
function belongings() {
  const seen: Record<string, string> = {};
  const walk = (path: string) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const file = join(path, entry.name);
      if (entry.isDirectory()) {
        seen[file] = 'folder';
        walk(file);
      } else {
        const { size, mtimeMs } = statSync(file);
        seen[file] = `${size} ${mtimeMs} ${createHash('sha256').update(readFileSync(file)).digest('hex')}`;
      }
    }
  };
  for (const path of [REAL.app, REAL.data, 'C:\\NAS', BACKUPS]) walk(path);
  const lines = (text: string) => text.split(/\r?\n/).map(line => line.trim());
  const ordinary = (line: string) => /galroon/i.test(line) && !/test/i.test(line);
  seen.credentials = lines(execFileSync('cmdkey', ['/list'], { encoding: 'utf8' }))
    .filter(ordinary)
    .join('\n');
  // Each value with the key it is in, so what belongs to the test version is told apart by its key.
  let key = '';
  seen.registry = lines(
    spawnSync('reg', ['query', 'HKCU\\Software', '/s', '/f', 'Galroon', '/d'], { encoding: 'utf8' }).stdout,
  )
    .map(line => (line.startsWith('HKEY_') ? (key = line) : `${key}: ${line}`))
    .filter(
      line => ordinary(line) && !/MuiCache|FeatureUsage|UserAssist|BagMRU|AppCompat|TrayNotify/i.test(line),
    )
    .sort()
    .join('\n');
  return seen;
}
function unchanged(before: Record<string, string>, when: string) {
  const now = belongings();
  const changes = [...new Set([...Object.keys(before), ...Object.keys(now)])].filter(
    k => before[k] !== now[k],
  );
  for (const key of changes) console.log(`CHANGED ${key}\n  was ${before[key]}\n  is  ${now[key]}`);
  expect(changes, `${when}, the released app and the person's files are as they were`).toEqual([]);
  console.log(`${when}: ${Object.keys(now).length} files, folders and settings are as they were`);
}

say('The released Galroon, in use');
execFileSync(released, ['/S'], { stdio: 'inherit' });
for (const [work, parts] of [
  ['Kaze no Uta', ['Kaze no Uta', 'Kaze no Uta Soundtrack', 'Kaze no Uta Save data']],
  ['Yoru no Tobari', ['Yoru no Tobari']],
] as const)
  for (const part of parts) {
    mkdirSync(join(NAS, part), { recursive: true });
    writeFileSync(join(NAS, part, 'data.zip'), `${work}: ${part}`);
  }
mkdirSync(BACKUPS, { recursive: true });
execFileSync(
  'cmdkey',
  ['/generic:Galroon/paired/11111111-1111-4111-8111-111111111111', '/user:Galroon', '/pass:real'],
  {
    stdio: 'inherit',
  },
);
const real = await start(program(REAL.app), 9331);
const everyday = await invoke<Session>(real.page, 'core_session');
await api(everyday, '/access/setup', { password: 'only-on-a-throwaway-pc' });
await real.page.reload();
await real.page.getByRole('navigation').first().waitFor();
const root = await api(everyday, '/roots', { path: NAS, label: 'NAS' });
await api(everyday, '/scans', { root_id: root.id, scope: '', exclude: [] });
await settled(everyday);
for (const title of ['Kaze no Uta', 'Yoru no Tobari']) {
  const { id } = await api(everyday, '/works', {
    title,
    original_title: title,
    developer: 'Studio',
    released: '2026-12-01',
  });
  for (const r of await api(everyday, '/resources'))
    if (r.path.startsWith(title))
      await api(everyday, `/resources/${r.id}/bind`, {
        work_id: id,
        release: 'Standard',
        revision: r.revision,
      });
}
const { path: backup } = await api(everyday, '/backups', { destination: BACKUPS, mode: 'portable' });
const { sha256 } = await api(everyday, '/backups/inspect', { path: backup });
const collection = async (s: Session) => ({
  library: (await api(s, '/context')).library,
  works: (await api(s, '/works')).map((w: { id: string; title: string; revision: number }) => [
    w.id,
    w.title,
    w.revision,
  ]),
  resources: (await api(s, '/resources')).map((r: { id: string; path: string }) => [r.id, r.path]),
});
const known = await collection(everyday);
console.log(known);

say('The test version beside it, both open');
execFileSync(trial, ['/S'], { stdio: 'inherit' });
console.log(readdirSync(TEST.app));
const test = await start(program(TEST.app), 9332);
const page = test.page;
await page.evaluate(() => localStorage.setItem('galroon.language', 'zh-TW'));
await page.reload();
await page.getByRole('button', { name: /逛逛示範收藏/ }).waitFor({ timeout: 60_000 });
await shot(page, 'windows-1-start');
desktop('windows-2-both');
let session = await invoke<Session>(page, 'core_session');
const context = await api(session, '/context');
expect(context.trial.sample).toContain('app.galroon.desktop.test');
expect(context.trial.build).toBe(process.env.GALROON_TRIAL);
expect(session.url).not.toBe(everyday.url);
expect(session.pid).not.toBe(everyday.pid);
expect(context.library.id).not.toBe(everyday.library_id);
expect((await invoke<Session>(real.page, 'core_session')).instance_id).toBe(everyday.instance_id);
expect(await collection(everyday)).toEqual(known);
// It cannot be talked into opening the everyday collection.
const pairing = await api(everyday, '/access/pairing', { name: 'Test version' }).catch(() => ({
  code: 'ABCDEFGHJKLM',
}));
const refusal = await invoke(page, 'pair_connection', { url: everyday.url, code: pairing.code }).then(
  () => 'paired',
  e => String(e),
);
expect(refusal).toContain('only opens its own collections');

say('The released app is closed, and everything of it is noted down');
await invoke(real.page, 'stop_core').catch(() => {});
await expect
  .poll(
    () =>
      spawnSync('tasklist', ['/FI', `PID eq ${everyday.pid}`], { encoding: 'utf8' }).stdout.includes(
        String(everyday.pid),
      ),
    {
      timeout: 60_000,
    },
  )
  .toBe(false);
await new Promise(r => setTimeout(r, 5000));
const before = belongings();

say('The sample: open it, look around, file something for real');
await page.getByRole('button', { name: /逛逛示範收藏/ }).click();
await page.locator('.home-hero, .home-hero-cover').first().waitFor({ timeout: 120_000 });
session = await invoke<Session>(page, 'core_session');
await settled(session);
const [sampleRoot] = await api(session, '/roots');
expect(sampleRoot.path).toContain('app.galroon.desktop.test');
expect(existsSync(sampleRoot.path)).toBe(true);
await page.waitForTimeout(2500);
await shot(page, 'windows-3-sample-home');
const go = async (hash: string) => {
  await page.evaluate(h => (location.hash = h), hash);
  await page.waitForTimeout(1500);
};
await go('#/library');
await expect(page.locator('.work-grid .work-card')).not.toHaveCount(0);
await expect(page.locator('.work-grid .cover-art').first()).toBeVisible();
await shot(page, 'windows-4-sample-library');
await page.locator('.work-grid .work-card').first().click();
await page.locator('.cast-character').first().waitFor();
await shot(page, 'windows-5-sample-work');
await go('#/organize');
await page.getByRole('tab', { name: /^待歸檔/ }).click();
await page.locator('.file-group').first().waitFor();
await expect(page.locator('.trial-files')).toHaveCount(0);
const filed = join(sampleRoot.path, '..', 'filed');
const waiting = page.locator('.file-row');
const inList = await waiting.count();
await page.getByRole('checkbox', { name: '全部選取' }).click();
await page.locator('.file-row').first().getByRole('checkbox').check();
// The folder that comes with the sample is filled in already.
await expect(page.locator('.file-destination input')).toHaveValue(/filed$/);
const chosen = (await waiting.first().locator('.file-name strong').getAttribute('title'))!;
const held = await hold(join(sampleRoot.path, chosen));
await page.locator('.file-dock .btn-primary').click();
await expect(page.locator('.file-report')).toContainText('正被其他程式使用', { timeout: 60_000 });
await shot(page, 'windows-5b-in-use');
await expect(waiting).toHaveCount(inList);
expect(
  readdirSync(filed)
    .flatMap(name => readdirSync(join(filed, name), { recursive: true }))
    .filter(f => /\.\w+$/.test(String(f))),
).toEqual([]);
held.kill();
await new Promise(r => setTimeout(r, 1000));
await page.getByRole('button', { name: '再試一次' }).click();
await expect(page.locator('.file-report')).toContainText('已歸檔 1 項', { timeout: 60_000 });
expect(readdirSync(filed).length).toBe(1);
await shot(page, 'windows-6-sample-filed');
unchanged(before, 'After using the sample');

say("A copy of the person's own collection, whose source is their real folder");
await invoke(page, 'restore_core', { path: backup, sha256 });
await page.reload();
await page.getByRole('navigation').first().waitFor({ timeout: 60_000 });
session = await invoke<Session>(page, 'core_session');
expect(await collection(session)).toEqual(known);
await go('#/library');
await expect(page.locator('.work-grid .work-card')).toHaveCount(2);
await shot(page, 'windows-7-copy-library');
const [mine] = await api(session, '/roots');
expect(mine.path.replace(/^\\\\\?\\/, '')).toBe(NAS);
await api(session, '/scans', { root_id: mine.id, scope: '', exclude: [] });
await settled(session);
await go('#/organize');
await page.getByRole('tab', { name: /^待歸檔/ }).click();
await page.locator('.file-group').first().waitFor();
const elsewhere = 'C:\\Filed';
mkdirSync(elsewhere, { recursive: true });
await expect(page.locator('.trial-files')).toBeVisible();
await page.locator('.file-destination input').fill(elsewhere);
await page.locator('.file-dock .btn-primary').click();
await expect(page.locator('.file-report')).toContainText('測試版只會更動示範收藏裡的檔案', {
  timeout: 60_000,
});
await shot(page, 'windows-8-copy-refused');
await expect(page.locator('.file-row')).toHaveCount(4);
await expect(page.getByRole('button', { name: /復原上一批/ })).toHaveCount(0);
expect(readdirSync(elsewhere)).toEqual([]);
const history = await api(session, '/backups');
for (const { id } of (history.items ?? history) as { id: string }[]) {
  const { status, body } = await ask(session, `/backups/${id}`, undefined, 'DELETE');
  console.log(`Delete backup: ${status} ${JSON.stringify(body)}`);
  expect(status).toBeGreaterThanOrEqual(400);
}
await go('#/settings/about');
await shot(page, 'windows-9-about');
unchanged(before, 'After using a copy of their collection');

say('The test version is removed');
await invoke(page, 'stop_core').catch(() => {});
await new Promise(r => setTimeout(r, 8000));
execFileSync(join(TEST.app, 'uninstall.exe'), ['/S'], { stdio: 'inherit' });
await expect.poll(() => existsSync(join(TEST.app, 'galroon-core.exe')), { timeout: 60_000 }).toBe(false);
console.log('Left behind:', existsSync(TEST.data) ? readdirSync(TEST.data) : 'nothing');
unchanged(before, 'After removing the test version');

say('The released app opens again as if nothing had been there');
const again = await start(program(REAL.app), 9333);
await again.page.getByRole('navigation').first().waitFor();
const later = await invoke<Session>(again.page, 'core_session');
expect(await collection(later)).toEqual(known);
await shot(again.page, 'windows-10-released-again');
say('All good');
process.exit(0);
