// Builds the demo collection through Core's own API: files on disk, a scan, bindings, statuses, lists and tags.
// Run alone with: node tests/ui/demo/seed.ts <state dir> <library dir>
import { closeSync, mkdirSync, openSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DemoCore } from './core.ts';
import { CROWDED, crowdedDescription, inbox, twoEditions, works } from './catalog.ts';
import { coverUrl, DemoVndb } from './vndb.ts';

/** Writes one file of the collection. The size is what the catalog should show; nothing is really that large. */
export type Write = (path: string, mib: number) => void;
const sparse: Write = (path, mib) => {
  closeSync(openSync(path, 'w'));
  truncateSync(path, mib * 1024 * 1024);
};
function place(write: Write, root: string, name: string, kind: 'dir' | 'file', mib: number) {
  const target = join(root, name);
  if (kind === 'file') return write(target, mib);
  mkdirSync(target, { recursive: true });
  write(join(target, mib > 1000 ? 'disc1.iso' : 'data.zip'), Math.max(1, mib - 1));
  writeFileSync(join(target, 'readme.txt'), 'demo\n');
}

export async function seed(state: string, library: string, write = sparse) {
  rmSync(state, { recursive: true, force: true });
  mkdirSync(state, { recursive: true });
  mkdirSync(library, { recursive: true });
  for (const work of works)
    for (const [name, kind, , mib] of work.files) place(write, library, name, kind, mib);

  const vndb = await new DemoVndb().start();
  vndb.offline = true;
  const core = await DemoCore.start(state, {
    GALROON_VNDB_API: vndb.url,
    GALROON_DLSITE_API: 'http://127.0.0.1:9',
    GALROON_STEAM_API: 'http://127.0.0.1:9',
  });
  try {
    const ids = new Map<string, string>();
    // Oldest first, so "recently added" follows the release order.
    for (const work of [...works].reverse()) {
      const { id } = await core.api<{ id: string }>('/works', {
        title: work.title,
        original_title: work.original ?? work.title,
        vndb_id: work.bare ? null : work.id,
        developer: work.studio,
        released: work.bare ? '' : work.released,
        description: work.id === CROWDED ? crowdedDescription : work.description,
        cover: work.bare ? '' : (work.cover ?? coverUrl(work.id)),
        tags: work.bare ? [] : work.tags,
      });
      ids.set(work.id, id);
      const { revision } = await core.api(`/works/${id}`);
      if (work.status !== 'none' || work.favorite)
        await core.api(`/works/${id}`, { revision, status: work.status, favorite: !!work.favorite });
      if (work.rating) {
        const { revision } = await core.api(`/works/${id}`);
        await core.api('/vndb_sync/rating', { work_id: id, revision, rating: work.rating });
      }
    }
    const root = await core.api<{ id: string }>('/roots', { path: library, label: 'NAS Galgame' });
    const settle = async () => {
      for (let i = 0; i < 600; i++) {
        const jobs = await core.api<{ items: { state: string }[] }>('/jobs?paged=true');
        if (!jobs.items.some(j => ['queued', 'running'].includes(j.state))) return;
        await new Promise(r => setTimeout(r, 200));
      }
    };
    const scan = async () => {
      // Core refuses a scan while a match is running.
      for (let i = 0; ; i++) {
        await settle();
        const refused = await core
          .api('/scans', { root_id: root.id, scope: '', exclude: [] })
          .then(() => null)
          .catch((e: Error) => e);
        if (!refused) break;
        if (i >= 40) throw refused;
        await new Promise(r => setTimeout(r, 250));
      }
      await settle();
    };
    await scan();
    const byName = new Map(
      works.flatMap(w => w.files.map(([name, , role]) => [name, { work: ids.get(w.id)!, role }] as const)),
    );
    for (let pass = 0; pass < 3; pass++) {
      const resources =
        await core.api<{ id: string; path: string; revision: number; bindings: unknown[] }[]>('/resources');
      for (const r of resources) {
        const name = r.path.split('/').pop()!,
          wanted = byName.get(name);
        const limited = wanted?.work === ids.get(twoEditions.work) && twoEditions.holds.test(name);
        if (wanted && !r.bindings.length)
          await core
            .api(`/resources/${r.id}/bind`, {
              work_id: wanted.work,
              release: limited ? twoEditions.limited : '通常版',
              revision: r.revision,
            })
            .catch(() => {});
      }
    }
    const bound =
      await core.api<{ id: string; path: string; revision: number; bindings: { work_id: string }[] }[]>(
        '/resources',
      );
    const kinds = bound.flatMap(r => {
      const wanted = byName.get(r.path.split('/').pop()!);
      return wanted && r.bindings.length
        ? [{ resource_id: r.id, revision: r.revision, work_id: wanted.work, role: wanted.role }]
        : [];
    });
    await core.api('/resource-kinds/apply', { items: kinds });

    type Edition = { id: string; label: string; revision: number; work_ids: string[] };
    const editions = await core.api<Edition[]>('/releases');
    for (const { id, label, revision, work_ids } of editions) {
      const index = works.findIndex(work => ids.get(work.id) === work_ids[0]);
      if (index % 6 === 5 || works[index]?.id === twoEditions.work) continue;
      const languages = ['ja', ...(index % 4 === 0 ? ['zh-Hant'] : []), ...(index % 5 === 0 ? ['en'] : [])];
      await core.api(`/releases/${id}`, { label, revision, work_ids, languages, platforms: ['Windows'] });
    }

    const twice = ids.has(twoEditions.work)
      ? await core.api(`/works/${ids.get(twoEditions.work)}/assets`)
      : { editions: [] };
    for (const { id, label, revision, vndb_id } of twice.editions)
      await core.api(`/releases/${id}`, {
        label,
        revision,
        vndb_id,
        work_ids: [ids.get(twoEditions.work)],
        languages: label === twoEditions.limited ? ['ja'] : ['ja', 'zh-Hant'],
        platforms: ['Windows'],
        edition_type: 'original',
        origin: 'official',
        released_date: label === twoEditions.limited ? '2026-10-16' : '2026-11-27',
        notes: label === twoEditions.limited ? '附小冊子與廣播劇' : '',
      });

    for (const [name, kind, mib] of inbox) place(write, library, name, kind, mib);
    await scan();

    const key = (i: number) => ({ work_key: `vndb:${works[i].id}`, title: works[i].title });
    for (const [name, description, members] of [
      ['夏天要玩的', '蟬聲、海邊與天台。', [0, 2, 6, 18, 34]],
      ['音樂神作', '光聽原聲帶就值得收藏。', [1, 5, 10, 32]],
      ['短篇，一個晚上讀完', '', [21, 23, 27, 29, 13]],
    ] as const) {
      const list = randomUUID();
      await core.api(`/lists/${list}`, {
        request_id: randomUUID(),
        revision: 0,
        edit: { action: 'create', name },
      });
      await core.api(`/lists/${list}`, {
        request_id: randomUUID(),
        revision: 1,
        edit: { action: 'update', name, description, pinned: name.startsWith('夏') },
      });
      await core.api(`/lists/${list}`, {
        request_id: randomUUID(),
        revision: 2,
        edit: { action: 'add', members: members.map(key) },
      });
    }
    // Lists of one and two works, one of them outside the collection, and a note on an entry.
    for (const [name, members] of [
      ['推薦給新手的第一部', [key(0)]],
      ['等特價', [key(8), { work_key: 'vndb:v990001', title: '星降る丘のコンパス' }, key(13)]],
    ] as const) {
      const list = randomUUID();
      await core.api(`/lists/${list}`, {
        request_id: randomUUID(),
        revision: 0,
        edit: { action: 'create', name },
      });
      await core.api(`/lists/${list}`, {
        request_id: randomUUID(),
        revision: 1,
        edit: { action: 'add', members },
      });
      if (members.length > 1) continue;
      const { entries } = await core.api<{ entries: { id: string }[] }>(`/lists/${list}`);
      await core.api(`/lists/${list}`, {
        request_id: randomUUID(),
        revision: 2,
        edit: {
          action: 'annotate',
          entry_id: entries[0].id,
          notes: '序章稍慢，過了第二天就停不下來。',
          preferred_release_id: null,
        },
      });
    }
    await core.api('/custom-tags', {
      name: '年度最愛',
      work_ids: [0, 3, 5, 15].map(i => ids.get(works[i].id)),
    });
    await core.api('/custom-tags', {
      name: '等中文化',
      work_ids: [8, 13, 25].map(i => ids.get(works[i].id)),
    });
    const value = (field: string, mode: string, values: string[]) => ({
      kind: 'field',
      predicate: { field, mode, values },
    });
    for (const [name, sort, children] of [
      [
        '今年想玩的',
        'year',
        [value('status', 'any', ['backlog', 'playing']), { kind: 'year', from: 2020, to: 2026 }],
      ],
      ['通關又喜歡', 'title', [value('status', 'any', ['completed']), value('favorite', 'any', ['true'])]],
    ] as const) {
      const list = randomUUID();
      const definition = {
        schema_version: 1,
        scope: 'collection',
        sort,
        descending: sort === 'year',
        rule: { kind: 'group', join: 'all', children },
      };
      await core.api(`/smart-lists/${list}`, {
        request_id: randomUUID(),
        revision: 0,
        edit: { action: 'save', name, description: '', pinned: false, definition },
      });
      await core
        .api(`/smart-lists/${list}/compute`, { request_id: randomUUID(), revision: 1 })
        .catch(() => {});
    }
    return {
      works: works.length,
      bound: kinds.length,
      resources: (await core.api<unknown[]>('/resources')).length,
    };
  } finally {
    await core.stop();
    await vndb.stop();
  }
}
if (process.argv[1]?.endsWith('seed.ts')) console.log(await seed(process.argv[2], process.argv[3]));
