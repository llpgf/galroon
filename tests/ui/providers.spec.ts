// Drive the public guide proxy and the regular UI with the same local source and an isolated collection.
import { cpSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { works } from './demo/catalog.ts';
import { DemoCore } from './demo/core.ts';
import { Providers } from './demo/providers.ts';
import { DemoVndb } from './demo/vndb.ts';

test('guide examples keep source aliases, covers, tag and trait membership and totals', async ({
  request,
}, info) => {
  test.setTimeout(90000);
  const source = await new DemoVndb().start();
  const work = works[0];
  const guide = await new Providers(info.outputPath('cache'), new Map([[work.id, 'Demo synopsis']]), {
    '/kana/': source.url + '/',
    '/v0/': source.others + '/v0/',
  }).start();
  try {
    const compare = async (path: string, data: object) => {
      const direct = await (await request.post(source.others + path, { data })).json();
      const proxy = await (await request.post(guide.url + path, { data })).json();
      expect(proxy).toEqual(direct);
      return direct;
    };
    const staff = await compare('/kana/staff', {
      filters: ['id', '=', 's900'],
      fields: 'name,aliases.name,description',
    });
    expect(staff.results[0].aliases).toHaveLength(2);
    const photos = await compare('/v0/search/persons', { keyword: 'demo' });
    expect(photos.data[0].images).toBeTruthy();
    const query = {
      filters: ['id', '=', work.id],
      fields: 'image.url,tags.id,tags.name,tags.category,tags.spoiler,description',
    };
    const raw = (await (await request.post(source.url + '/vn', { data: query })).json()).results[0];
    const example = (await guide.json('/kana/vn', query)).results[0];
    expect(example).toEqual({ ...raw, description: 'Demo synopsis' });
    expect(new Set(raw.tags.map((tag: { category: string }) => tag.category)).size).toBeGreaterThan(1);
    const base = info.outputPath('seed');
    const initial = await DemoCore.start(base, { ...guide.env, GALROON_VNDB_API: 'http://127.0.0.1:9' });
    try {
      await initial.api('/works', {
        title: work.title,
        original_title: work.title,
        vndb_id: work.id,
        developer: work.studio,
        released: work.released,
        cover: raw.image.url,
        tags: work.tags,
      });
    } finally {
      await initial.stop();
    }
    const measure = async (name: string, api: string) => {
      const dir = info.outputPath(name);
      cpSync(base, dir, { recursive: true });
      const core = await DemoCore.start(dir, { ...guide.env, GALROON_VNDB_API: api });
      try {
        await expect
          .poll(async () => (await core.api('/statistics')).taste.pending, { timeout: 35000 })
          .toBe(0);
        const { taste } = await core.api('/statistics?distribution=true');
        expect(taste.kinks.characters).toBeGreaterThan(0);
        expect(taste.kinks.tags.length).toBeGreaterThan(0);
        expect(taste.kinks.other_tags.length).toBeGreaterThan(0);
        return { themes: taste.kinks, characters: taste.likes.characters };
      } finally {
        await core.stop();
      }
    };
    const normal = await measure('normal', source.url);
    expect(await measure('guide', guide.env.GALROON_VNDB_API)).toEqual(normal);
  } finally {
    await guide.stop();
    await source.stop();
  }
});
