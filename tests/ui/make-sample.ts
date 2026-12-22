// Packs the demo collection as the sample that a test build brings along: the files, and a backup of its catalog with
// the covers inside. Run with: node tests/ui/make-sample.ts <output folder>
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { crc32 } from 'node:zlib';
import { chromium } from '@playwright/test';
import { charactersOf, works } from './demo/catalog.ts';
import { DemoCore } from './demo/core.ts';
import { seed, type Write } from './demo/seed.ts';
import { coverUrl, DemoVndb, portraitUrl } from './demo/vndb.ts';
import { ART, paint } from './stage.ts';

const out = process.argv[2];
if (!out) throw new Error('Say where to put the sample');
const work = '/tmp/galroon-sample';
rmSync(work, { recursive: true, force: true });
rmSync(out, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
mkdirSync(out, { recursive: true });

/** A real archive with one stored file, so copying and extracting work on the sample too. A thousandth of the size. */
const archive: Write = (path, mib) => {
  const name = Buffer.from(`${basename(path).replace(/\.\w+$/, '')}.txt`, 'utf8');
  const data = Buffer.alloc(Math.max(1, mib) * 1024, 'Galroon sample file. There is no game in here.\r\n');
  const crc = crc32(data);
  const fields = (signature: number, rest: number[]) => {
    const head = Buffer.alloc(4 + rest.length * 2);
    head.writeUInt32LE(signature, 0);
    rest.forEach((value, i) => head.writeUInt16LE(value, 4 + i * 2));
    return head;
  };
  const words = (value: number) => [value & 0xffff, value >>> 16];
  // Version, UTF-8 names, stored, a date, then checksum, sizes and lengths.
  const common = [20, 0x800, 0, 0, 0x5b99, ...words(crc), ...words(data.length), ...words(data.length)];
  const local = Buffer.concat([fields(0x04034b50, [...common, name.length, 0]), name, data]);
  const central = Buffer.concat([
    fields(0x02014b50, [20, ...common, name.length, 0, 0, 0, 0, 0, 0, 0, 0]),
    name,
  ]);
  const end = fields(0x06054b50, [0, 0, 1, 1, ...words(central.length), ...words(local.length), 0]);
  writeFileSync(path, Buffer.concat([local, central, end]));
};
const state = join(work, 'state');
const library = join(work, 'library');
console.log(await seed(state, library, archive));

const browser = await chromium.launch({ channel: 'chrome' });
await paint(browser);
await browser.close();

const vndb = await new DemoVndb().start();
const env = {
  GALROON_VNDB_API: vndb.url,
  GALROON_DLSITE_API: 'http://127.0.0.1:9',
  GALROON_STEAM_API: 'http://127.0.0.1:9',
};
let core = await DemoCore.start(state, env);
// Opening every work once keeps its cast and staff, which nobody else could provide later.
const items = await core.api<{ id: string; vndb_id: string | null }[]>('/works');
for (const { id, vndb_id } of items) if (vndb_id) await core.api(`/works/${id}/exploration`);
await core.stop();

const catalog = new DatabaseSync(join(state, 'library.sqlite'));
const kept = catalog.prepare("SELECT key,value FROM settings WHERE key LIKE 'exploration.v4.work.%'").all();
catalog.close();
const art = new DatabaseSync(join(state, 'artwork-library.sqlite'));
art.exec(
  'CREATE TABLE IF NOT EXISTS images(url TEXT PRIMARY KEY,mime TEXT NOT NULL,data BLOB NOT NULL); CREATE TABLE IF NOT EXISTS profiles(key TEXT PRIMARY KEY,value TEXT NOT NULL)',
);
const image = art.prepare("INSERT OR REPLACE INTO images(url,mime,data) VALUES(?,'image/jpeg',?)");
for (const w of works.filter(w => !w.bare)) {
  image.run(coverUrl(w.id), readFileSync(join(ART, `cv${w.id.slice(1)}.jpg`)));
  for (const c of charactersOf(w))
    image.run(portraitUrl(c.id), readFileSync(join(ART, `ch${c.id.slice(1)}.jpg`)));
}
const profile = art.prepare('INSERT OR REPLACE INTO profiles(key,value) VALUES(?,?)');
for (const { key, value } of kept) profile.run(key as string, value as string);
art.exec('PRAGMA wal_checkpoint(TRUNCATE)');
art.close();

core = await DemoCore.start(state, env);
const { library: named } = await core.api<{ library: { revision: number } }>('/context');
await core.api('/context', { name: '示範收藏', revision: named.revision });
const { path } = await core.api<{ path: string }>('/backups', { destination: work, mode: 'portable' });
await core.stop();
await vndb.stop();
cpSync(path, join(out, 'backup'), { recursive: true });
cpSync(library, join(out, 'library'), { recursive: true });

const manifest = JSON.parse(readFileSync(join(out, 'backup/manifest.json'), 'utf8'));
const unfit = readdirSync(join(out, 'library'), { recursive: true }).filter(name =>
  String(name)
    .split('/')
    .some(part => /[<>:"\\|?*]|[ .]$/.test(part)),
);
if (unfit.length) throw new Error(`Windows cannot hold: ${unfit.join(', ')}`);
if (!manifest.artwork || !existsSync(join(out, 'backup', manifest.artwork.file)))
  throw new Error('No covers');
if (kept.length < 30) throw new Error(`Only ${kept.length} works were opened`);
console.log({ works: items.length, opened: kept.length, covers: manifest.artwork });
