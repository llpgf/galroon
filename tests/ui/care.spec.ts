// Library care, text size and the name of the computer, driven through the real page against a real Core.
import { existsSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { answer } from './settings-screens.ts';
import { ORIGIN, connect, setStage, type Stage, ROOT } from './stage.ts';

const LIBRARY = join(ROOT, 'care', 'NAS/Galgame');
let stage: Stage, page: Page, errors: string[];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stage = await setStage(browser, 'care');
});
test.afterAll(() => stage?.stop());
test.beforeEach(async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 860 },
    reducedMotion: 'reduce',
  });
  page = await context.newPage();
  errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await connect(page, stage.core, 'en');
});
test.afterEach(async () => {
  expect(errors).toEqual([]);
  await page.context().close();
});
const go = async (hash: string) => {
  await page.goto(`${ORIGIN}/${hash}`);
  await page.locator('.page:visible').first().waitFor();
};
const row = (text: string) => page.locator('.set-row:visible', { hasText: text });
/** Runs a full scan and waits until nothing is on its way. */
async function rescan() {
  const [root] = await stage.core.api<{ id: string }[]>('/roots');
  await expect
    .poll(
      () =>
        stage.core.api('/scans', { root_id: root.id, scope: '', exclude: [] }).then(
          () => 'started',
          (e: Error) => e.message,
        ),
      { timeout: 30_000 },
    )
    .toBe('started');
  await expect
    .poll(
      async () => {
        const { items } = await stage.core.api<{ items: { kind: string; state: string }[] }>(
          '/jobs?paged=true',
        );
        return items.filter(job => job.kind === 'scan' && ['queued', 'running'].includes(job.state)).length;
      },
      { timeout: 30_000 },
    )
    .toBe(0);
}

test('the text size follows the keys and the setting, and stays', async () => {
  await page.addInitScript(() => {
    const shell = (window as any).__TAURI_INTERNALS__,
      before = shell.invoke;
    shell.metadata = { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } };
    (window as any).zooms = [];
    shell.invoke = async (command: string, args: any) => {
      if (command !== 'plugin:webview|set_webview_zoom') return before(command, args);
      (window as any).zooms.push(args.value);
    };
  });
  const zooms = () => page.evaluate(() => (window as any).zooms);
  await go('#/settings');
  await page.getByLabel('Text size').selectOption('125');
  await expect.poll(zooms).toEqual([1.25]);
  await page.keyboard.press('ControlOrMeta+-');
  await expect(page.getByLabel('Text size')).toHaveValue('110');
  await page.reload();
  await expect(page.getByLabel('Text size')).toHaveValue('110');
  await expect.poll(zooms).toEqual([1.1]);
  await page.keyboard.press('ControlOrMeta+0');
  await expect(page.getByLabel('Text size')).toHaveValue('100');
});

test('the computer gets a new name that About shows too', async () => {
  await go('#/settings/core');
  await page.getByLabel('Name of this computer').fill('Attic NAS');
  await row('Name of this computer').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Name saved')).toBeVisible();
  await page.getByRole('link', { name: 'About' }).click();
  await expect(page.getByRole('heading', { name: 'Core on Attic NAS' })).toBeVisible();
});

test('automatic matching can be turned off for the whole collection', async () => {
  await go('#/settings/care');
  const toggle = page.getByRole('switch', { name: 'Match new files automatically' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(row('Match new files automatically')).toContainText('wait to be matched by you');
  expect((await stage.core.api('/matching')).enabled).toBe(false);
  await page.reload();
  await expect(toggle).not.toBeChecked();
});

test('a preferred source shows its effect before it is applied', async () => {
  await go('#/settings/care');
  await page.getByLabel('Studio').selectOption('steam');
  const verdict = page.locator('.set-attention');
  await expect(verdict).toContainText('No work changes');
  await verdict.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Studio')).toHaveValue('');
  await page.getByLabel('Studio').selectOption('steam');
  await verdict.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('Preferred sources saved')).toBeVisible();
  await expect(verdict).toHaveCount(0);
  expect((await stage.core.api('/metadata/defaults')).defaults).toEqual({ developer: 'steam' });
});

test('works follow the preferred source, and go back when it is taken away', async () => {
  const title = '硝子の街のソナタ';
  const { id } = (await stage.core.api<{ id: string; title: string }[]>('/works')).find(
    w => w.title === title,
  )!;
  const read = () => stage.core.api<{ title: string; revision: number }>(`/works/${id}`);
  await stage.core.api(`/works/${id}/metadata/fetch-source`, {
    revision: (await read()).revision,
    source: 'bangumi',
    id: '7002',
  });
  expect((await read()).title).toBe(title);
  await go('#/settings/care');
  const verdict = page.locator('.set-attention');
  const prefer = async (source: string) => {
    await page.getByLabel('Display title').selectOption(source);
    await expect(verdict).toContainText('1 work changes');
    await expect(verdict.getByRole('listitem')).toHaveCount(1);
  };
  await prefer('bangumi');
  await expect(verdict.locator('ins')).toHaveText('玻璃之城奏鸣曲');
  expect((await read()).title).toBe(title);
  await verdict.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('1 work changed')).toBeVisible();
  expect((await read()).title).toBe('玻璃之城奏鸣曲');
  await prefer('');
  await verdict.getByRole('button', { name: 'Apply' }).click();
  await expect(verdict).toHaveCount(0);
  expect((await read()).title).toBe(title);
});

test('clears the records of files that are gone, and keeps the one that came back', async () => {
  await go('#/settings/care');
  await expect(page.getByText('No files are missing')).toBeVisible();
  const works = (await stage.core.api('/dashboard')).works;
  const folders = readdirSync(LIBRARY).filter(name => existsSync(join(LIBRARY, name, 'readme.txt')));
  for (const name of folders.slice(0, 2)) rmSync(join(LIBRARY, name, 'readme.txt'));
  await rescan();
  await go('#/sources');
  await page.getByRole('link', { name: 'See missing files' }).click();
  await expect(row('2 missing files')).toBeVisible();
  const list = page.getByRole('list', { name: 'Missing files' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await list.getByRole('checkbox').first().check();
  await page.getByRole('button', { name: 'Clear records' }).click();
  const ask = page.getByRole('group', { name: 'Clear the record of 1 file?' });
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Clear records' }).click();
  await ask.getByRole('button', { name: 'Clear records' }).click();
  await expect(row('1 missing file')).toBeVisible();
  await page.getByLabel('Select everything missing from this source').check();
  await page.getByRole('button', { name: 'Clear records' }).click();
  await ask.getByRole('button', { name: 'Clear records' }).click();
  await expect(page.getByText('No files are missing')).toBeVisible();
  expect((await stage.core.api('/dashboard')).works).toBe(works);
});

test('lists what scans skip, and finds it by reason', async () => {
  writeFileSync(join(LIBRARY, '.DS_Store'), 'x');
  symlinkSync(ROOT, join(LIBRARY, 'shortcut'));
  await rescan();
  await go('#/settings/care');
  await row('2 skipped items').getByRole('button', { name: 'Show' }).click();
  const list = page.getByRole('list', { name: 'Skipped by scans' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await page.getByLabel('Reason').selectOption('link');
  await expect(list.getByRole('listitem')).toHaveText(['shortcutLink to another place']);
  await page.getByLabel('Reason').selectOption('');
  await page.getByLabel('Search paths').fill('ds_store');
  await expect(list.getByRole('listitem')).toHaveText(['.DS_StoreSystem file']);
  rmSync(join(LIBRARY, 'shortcut'));
});

test('takes cards without files out of the collection, one or several, and puts them back', async () => {
  const add = (title: string) => stage.core.api<{ id: string }>('/works', { title });
  const { id } = await add('A wrong match');
  await add('Another wrong match');
  const titles = async () => (await stage.core.api<{ title: string }[]>('/works')).map(work => work.title);
  const toast = page.locator('.toast').last(),
    sheet = page.locator('dialog.sheet[open]');

  // With files it stays, and the sheet says what to do first.
  let owned = '';
  const withFiles = async () => {
    const works = await stage.core.api<{ id: string; resources: number }[]>('/works');
    return (owned = works.find(work => work.resources)?.id || '');
  };
  await expect.poll(withFiles, { timeout: 60_000 }).not.toBe('');
  await go(`#/library/work/${owned}`);
  const remove = async () => {
    await page.locator('.work-actions').getByRole('button', { name: 'More options' }).click();
    await page.locator('.work-actions').getByRole('button', { name: 'Remove from the collection' }).click();
  };
  await remove();
  await expect(sheet).toContainText('can’t be removed');
  await expect(sheet.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Close' }).last().click();

  await go(`#/library/work/${id}`);
  await expect(page.locator('.work-info h1')).toHaveText('A wrong match');
  await remove();
  await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(toast).toContainText('1 work removed.');
  expect(await titles()).not.toContain('A wrong match');
  await page.keyboard.press('Control+z');
  await expect(toast).toContainText('1 work is back.');
  expect(await titles()).toContain('A wrong match');

  await go('#/settings/care');
  await row('Works without files').getByRole('button', { name: 'Show them' }).click();
  const cards = page.locator('.work-grid .work-card').filter({ hasText: 'wrong match' });
  await expect(cards).toHaveCount(2);
  await cards.first().locator('.work-card-open').click({ button: 'right' });
  await cards.nth(1).locator('.work-card-open').click();
  await page.keyboard.press('Delete');
  await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(toast).toContainText('2 works removed.');
  await expect(page.locator('.selection-bar')).toHaveCount(0);

  await go('#/settings/care');
  const kept = page.locator('.removed-works li');
  await expect(kept).toHaveCount(2);
  await kept
    .filter({ hasText: 'Another' })
    .getByRole('button', { name: /for good$/ })
    .click();
  await kept.filter({ hasText: 'Another' }).getByRole('button', { name: 'Delete for good' }).click();
  await expect(kept).toHaveCount(1);
  await kept.getByRole('button', { name: 'Restore' }).click();
  await expect(row('No removed works')).toBeVisible();
  expect(await titles()).toContain('A wrong match');
  expect(await titles()).not.toContain('Another wrong match');
});

test('removing a source shows what goes, keeps the works and leaves the disk alone', async () => {
  const before = readdirSync(LIBRARY, { recursive: true }).length;
  const works = (await stage.core.api('/dashboard')).works;
  await go('#/sources');
  await page.getByRole('button', { name: 'More for NAS Galgame' }).click();
  await page.getByRole('button', { name: 'Remove source…' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('Works left without any files');
  await sheet.getByRole('button', { name: 'Remove source' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('NAS Galgame was removed')).toBeVisible();
  expect(await stage.core.api('/roots')).toEqual([]);
  expect((await stage.core.api('/dashboard')).works).toBe(works);
  expect(readdirSync(LIBRARY, { recursive: true }).length).toBe(before);
});

test('an offline source offers nothing to clear', async () => {
  await answer(page, '/files/missing', {
    sources: [{ id: 'x', label: 'Old disk', missing: 3, remaining: 0, hold: 'offline' }],
    root: 'x',
    items: [],
    total: 0,
  });
  await go('#/settings/care');
  await expect(row('3 missing files')).toContainText('This source is offline');
  await expect(page.getByRole('button', { name: 'Clear records' })).toHaveCount(0);
});
