// Builds the demo collection through Core's own API: files on disk, a scan, bindings, statuses, lists and tags.
// Run alone with: node tests/ui/demo/seed.ts <state dir> <library dir>
import { closeSync, mkdirSync, openSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DemoCore } from './core.ts';
import { inbox, twoEditions, works } from './catalog.ts';
import { coverUrl, DemoVndb } from './vndb.ts';

function sparse(path: string, mib: number) {
  closeSync(openSync(path, 'w'));
  truncateSync(path, mib * 1024 * 1024);
}
function place(root: string, name: string, kind: 'dir' | 'file', mib: number) {
  const target = join(root, name);
  if (kind === 'file') return sparse(target, mib);
  mkdirSync(target, { recursive: true });
  sparse(join(target, mib > 1000 ? 'disc1.iso' : 'data.zip'), Math.max(1, mib - 1));
  writeFileSync(join(target, 'readme.txt'), 'demo\n');
}

export async function seed(state: string, library: string) {
  rmSync(state, { recursive: true, force: true });
  mkdirSync(state, { recursive: true });
  mkdirSync(library, { recursive: true });
  for (const work of works) for (const [name, kind, , mib] of work.files) place(library, name, kind, mib);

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
        original_title: work.title,
        vndb_id: work.bare ? null : work.id,
        developer: work.studio,
        released: work.bare ? '' : work.released,
        description: work.description,
        cover: work.bare ? '' : coverUrl(work.id),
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
      await core.api('/scans', { root_id: root.id, scope: '', exclude: [] }).catch(() => {});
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

    const { editions } = await core.api(`/works/${ids.get(twoEditions.work)}/assets`);
    for (const { id, label, revision, vndb_id } of editions)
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

    for (const [name, kind, mib] of inbox) place(library, name, kind, mib);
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
    await core.api('/custom-tags', {
      name: '年度最愛',
      work_ids: [0, 3, 5, 15].map(i => ids.get(works[i].id)),
    });
    await core.api('/custom-tags', {
      name: '等中文化',
      work_ids: [8, 13, 25].map(i => ids.get(works[i].id)),
    });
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
