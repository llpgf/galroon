// The demo Core with well-known works in place of the invented ones, for the pictures of the guides.
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { inbox, works, type DemoWork } from './demo/catalog.ts';
import { DemoCore } from './demo/core.ts';
import { arrived, known, loved } from './demo/known.ts';
import { Providers } from './demo/providers.ts';
import { seed } from './demo/seed.ts';
import { FAVOURITES, ROOT } from './stage.ts';

export type Language = 'zh-TW' | 'en';
/** Asked for once and used by every later run; delete the folder to ask again. */
const KEPT = process.env.GALROON_UI_KNOWN || '/tmp/galroon-ui/known';

type Vn = {
  id: string;
  title: string;
  alttitle: string | null;
  released: string;
  titles: { lang: string; title: string }[];
  image: { url: string } | null;
  developers: { name: string; original: string | null }[];
  tags: { name: string; category: string; rating: number; spoiler: number }[];
};
export const providers = (language: Language) =>
  new Providers(KEPT, new Map(known.map(work => [work.id, language === 'en' ? work.en : work.zh]))).start();

/** Puts the known works in the place of the invented ones. Returns their names in the other languages. */
export async function castKnown(sites: Providers, language: Language) {
  const { results } = await sites.json('/kana/vn', {
    filters: ['or', ...known.map(work => ['id', '=', work.id])],
    fields:
      'title,alttitle,released,titles.lang,titles.title,image.url,developers.name,developers.original,tags.name,tags.rating',
    results: 100,
  });
  const found = new Map((results as Vn[]).map(vn => [vn.id, vn]));
  const names: { japanese: string; latin: string; chinese?: string }[] = [];
  const cast = known.map((work, i): DemoWork => {
    const vn = found.get(work.id);
    if (!vn?.image) throw new Error(`${work.id} has no cover for a public page`);
    const japanese = vn.alttitle || vn.title,
      { name, original } = vn.developers[0];
    const studio = (language === 'en' ? name : original || name).replace(/株式会社|合同会社|有限会社/, '');
    // A folder on a share for Windows cannot have these in its name.
    const named = japanese.replace(/[\\/:*?"<>|]/g, '_');
    const files: DemoWork['files'] = [
      [
        `[${vn.released.slice(2).replaceAll('-', '')}][${studio.replace(/[\\/:*?"<>|]/g, '_')}] ${named}`,
        'dir',
        'main',
        Math.round(work.size * 1024),
      ],
    ];
    if (i % 3 === 0) files.push([`${named} 店舗特典`, 'dir', 'extra', 180 + i * 7]);
    if (i % 4 === 1)
      files.push([`${named} オリジナルサウンドトラック [FLAC]`, 'dir', 'soundtrack', 410 + i * 5]);
    if (i % 5 === 0) files.push([`${named} 全CGセーブデータ.zip`, 'file', 'save', 2]);
    names.push({
      japanese,
      latin: vn.title,
      chinese:
        vn.titles.find(t => t.lang === 'zh-Hant')?.title || vn.titles.find(t => t.lang === 'zh-Hans')?.title,
    });
    return {
      id: work.id,
      title: language === 'en' ? vn.title : japanese,
      original: japanese,
      cover: vn.image.url,
      latin: vn.title,
      studio,
      released: vn.released,
      tags: vn.tags
        .filter(tag => tag.category === 'cont' && !tag.spoiler)
        .sort((a, b) => b.rating - a.rating)
        .slice(0, 6)
        .map(tag => tag.name),
      scene: 'stars',
      hue: 0,
      status: work.status,
      favorite: work.favorite,
      rating: work.rating,
      description: language === 'en' ? work.en : work.zh,
      files,
    };
  });
  works.splice(0, works.length, ...cast);
  inbox.splice(0, inbox.length, ...arrived);
  Object.assign(FAVOURITES, loved);
  return names;
}
export async function setKnownStage(name: string, language: Language) {
  rmSync(join(ROOT, name), { recursive: true, force: true });
  mkdirSync(join(ROOT, name), { recursive: true });
  const sites = await providers(language);
  const names = await castKnown(sites, language);
  const state = join(ROOT, name, 'state');
  await seed(state, join(ROOT, name, 'NAS/Galgame'));
  const core = await DemoCore.start(state, sites.env);
  return {
    core,
    sites,
    names,
    stop: async () => {
      await core.stop();
      await sites.stop();
    },
  };
}
