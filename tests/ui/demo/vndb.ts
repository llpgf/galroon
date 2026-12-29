// A tiny offline stand-in for api.vndb.org/kana that knows only the demo collection.
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import {
  calendarTitles,
  charactersOf,
  CROWDED,
  crowdedDescription,
  crowdedStaff,
  crowdedTags,
  staff,
  traits,
  unowned,
  VOICE_WITH_PHOTO,
  works,
  type DemoWork,
} from './catalog.ts';

export const coverUrl = (id: string) => `https://t.vndb.org/cv/${id.slice(-2)}/${id.replace(/\D/g, '')}.jpg`;
export const portraitUrl = (id: string) =>
  `https://t.vndb.org/ch/${id.slice(-2).replace(/\D/, '0')}/${id.replace(/\D/g, '')}.jpg`;
const image = (url: string) => ({ url, sexual: 0, violence: 0 });
const studioId = (name: string) => `p${500 + [...new Set(works.map(w => w.studio))].indexOf(name)}`;
const developer = (name: string) => ({ id: studioId(name), name, original: null });

const singer = (() => {
  const { id, name, original } = staff.find(s => s.id === VOICE_WITH_PHOTO)!;
  return { id, aid: Number(id.slice(1)), name, original, role: 'songs', eid: null, note: 'Ending' };
})();

/** What other readers think, spread the way real scores are: most between 6.5 and 8.5. */
const publicScore = (n: number) => ({
  rating: 62 + ((n * 37) % 27),
  votecount: 40 + ((n * 97) % 900),
  length_minutes: 240 + ((n * 53) % 40) * 75,
});
const tagNames = [...new Set([...works.flatMap(w => w.tags), ...crowdedTags])];
const erotic = [
  'Outdoor Sex',
  'Bathroom Sex',
  'Cosplay Sex',
  'Light Bondage',
  'Blindfold',
  'Femdom',
  'Handjob',
];
/** As on VNDB, from Core's own table, so that the demo has translations. Made up where VNDB has no such tag. */
const known = new Map(
  readFileSync(new URL('../../../crates/core/src/translation/terms.tsv', import.meta.url), 'utf8')
    .split('\n')
    .map(line => line.split('\t'))
    .filter(([id]) => id.startsWith('g'))
    .map(([id, name]) => [name, id]),
);
const all = [...tagNames, ...erotic];
const tagId = (name: string) => known.get(name) || `g${90000 + all.indexOf(name)}`;
/** What the statistics ask for: tags by their identity only, spoiler marks and ratings with them. */
const tagsById = (work: DemoWork, n: number) =>
  [...work.tags, ...erotic.filter((_, i) => (n * 5 + (900 + i) * 3) % 7 < 3)].map(name => ({
    id: tagId(name),
    rating: 2,
    spoiler: 0,
    lie: false,
  }));
const tagTerms = [
  ...tagNames.map(name => ({ id: tagId(name), name, category: 'cont' })),
  ...erotic.map(name => ({ id: tagId(name), name, category: 'ero' })),
];
const moreTraits = [
  ['i29', 'Hair', 'Short'],
  ['i18', 'Hair', 'Ponytail'],
  ['i90003', 'Hair', 'Silver'],
  ['i115', 'Eyes', 'Red'],
  ['i217', 'Personality', 'Tsundere'],
  ['i1034', 'Personality', 'Mysterious'],
  ['i724', 'Personality', 'Energetic'],
  ['i146', 'Clothes', 'Glasses'],
  ['i141', 'Clothes', 'Kimono'],
  ['i90009', 'Clothes', 'Maid Uniform'],
  ['i1037', 'Role', 'Singer'],
  ['i360', 'Role', 'Librarian'],
  ['i3347', 'Body', 'Tall'],
  ['i55', 'Body', 'Slim'],
  ['i122', 'Body', 'Muscular'],
  ['i1104', 'Engages in (Sexual)', 'Outdoor Sex'],
  ['i90016', 'Engages in (Sexual)', 'Kissing'],
].map(([id, group_name, name]) => ({
  id,
  group_name,
  name,
  sexual: group_name.includes('Sexual'),
}));
const traitsById = (id: string) => {
  const n = Number(id.slice(1));
  return [
    ...traits.filter((_, i) => (n + i) % 3 === 0),
    ...moreTraits.filter((_, i) => (n * 7 + i * 5) % 4 === 0),
  ];
};
function vn(work: DemoWork, n = works.indexOf(work)) {
  const cast = charactersOf(work),
    crowded = work.id === CROWDED;
  const related = [works[(n + 9) % 36], works[(n + 17) % 36]];
  return {
    id: work.id,
    title: work.latin,
    alttitle: work.title,
    titles: [
      { lang: 'ja', title: work.title },
      ...(work.title === '硝子の街のソナタ' ? [{ lang: 'zh-Hans', title: '玻璃之城奏鸣曲' }] : []),
    ],
    aliases: [],
    // One work met on VNDB, too, has more to say than fits.
    description: crowded || n === 1 ? crowdedDescription : work.description,
    released: work.released,
    image: image(coverUrl(work.id)),
    ...publicScore(n),
    developers: [developer(work.studio)],
    tags: [
      ...(crowded ? crowdedTags : work.tags),
      ...erotic.filter((_, i) => (n * 5 + (900 + i) * 3) % 7 < 3),
    ].map(name => ({
      category: erotic.includes(name) ? 'ero' : 'cont',
      id: tagId(name),
      name,
      spoiler: 0,
      lie: false,
    })),
    staff: (crowded ? crowdedStaff : staff)
      .filter(s => s.role !== 'voice')
      .map(s => ({
        id: s.id,
        aid: Number(s.id.slice(1)),
        name: s.name,
        original: s.original,
        role: s.role,
        eid: null,
        note: s.note || null,
      }))
      // One of the voices also sings now and then.
      .concat(n % 7 === 3 ? [singer] : []),
    va: cast.map(c => {
      const s = staff.find(x => x.id === c.staff)!;
      return {
        staff: { id: s.id, aid: Number(s.id.slice(1)), name: s.name, original: s.original },
        note: c.voiceNote || null,
        character: character(c.id)!,
      };
    }),
    relations:
      n < 36
        ? related.map((r, i) => ({
            id: r.id,
            title: r.latin,
            alttitle: r.title,
            relation: i ? 'char' : 'seq',
            image: image(coverUrl(r.id)),
          }))
        : [],
  };
}
function character(id: string) {
  for (const work of works) {
    const c = charactersOf(work).find(x => x.id === id);
    if (c)
      return {
        id: c.id,
        name: c.name,
        original: c.original,
        description: '總是笑著說「沒關係」的人。',
        image: c.faceless ? null : image(portraitUrl(c.id)),
        aliases: [],
        birthday: [4, 7],
        age: 18,
        height: 158,
        blood_type: 'a',
        traits,
        vns: [{ id: work.id, title: work.title, role: c.role, spoiler: 0 }],
      };
  }
}
/** Bangumi's search gives whoever is near, so the answer is the same whoever is asked for. */
const persons = [
  { id: 9002, name: '森夜さとみ', image: '' },
  {
    id: 9001,
    name: staff.find(s => s.id === VOICE_WITH_PHOTO)!.original.replace(/\s/g, ''),
    image: 'https://lain.bgm.tv/r/400/pic/crt/l/00/01/9001_prsn_demo1.jpg?r=1',
  },
].map(({ image, ...person }) => ({
  ...person,
  type: 1,
  career: ['seiyu'],
  gender: null,
  infobox: [],
  images: { medium: image },
}));
/** The Steam page of some works, and what the store calls a game that is no visual novel. */
const steam: Record<string, number> = {
  [works.find(w => w.title === '夏空のアステリズム')!.id]: 910001,
  v800021: 910021,
};
const store = [
  { id: 910021, name: '圣夜的王冠少女' },
  { id: 910099, name: '圣夜 Golf' },
];
/** What Bangumi has: two that VNDB has too, and one that only it knows. */
const subjects = [
  { id: 7001, name: '聖夜のクラウンメイデン', name_cn: '圣夜的王冠少女', date: '2026-12-25' },
  {
    id: 7002,
    name: '硝子の街のソナタ',
    name_cn: '玻璃之城奏鸣曲',
    date: works.find(w => w.title === '硝子の街のソナタ')!.released,
  },
  { id: 7003, name: '聖夜の小さな同人誌', name_cn: '圣夜的小小同人志', date: '2015-08-14' },
].map(subject => ({ ...subject, type: 4, images: {}, infobox: [], nsfw: false }));
type Filter = [string, string, unknown] | ['and' | 'or', ...Filter[]];
function match(filter: Filter, test: (field: string, value: unknown) => boolean): boolean {
  if (!Array.isArray(filter)) return true;
  if (filter[0] === 'and') return (filter.slice(1) as Filter[]).every(f => match(f, test));
  if (filter[0] === 'or') return (filter.slice(1) as Filter[]).some(f => match(f, test));
  return test(filter[0], filter[2]);
}
const idOf = (value: unknown) => (Array.isArray(value) ? String(value[2]) : String(value));
const folded = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s！!？?～~。、,:：]/g, '');
const called = (words: unknown, ...names: string[]) =>
  names.some(name => folded(name).includes(folded(String(words))));
/** Another name of the first voice. */
const ALIAS = { aid: 1900, name: '佐藤 詩乃', latin: 'Satou Shino', ismain: false };

function answer(endpoint: string, body: any): unknown[] {
  const filters = body.filters as Filter;
  if (endpoint === 'vn') {
    const others = unowned
      .filter(w =>
        match(filters, (field, value) =>
          field === 'id'
            ? w.id === value
            : field === 'search' && folded(w.alttitle + ' ' + w.title).includes(folded(String(value))),
        ),
      )
      .map(({ studio, ...w }) => ({
        ...w,
        aliases: [],
        image: image(coverUrl(w.id)),
        developers: [developer(studio)],
        tags: [],
      }));
    const known = works
      .filter(w => !w.bare)
      .filter(w =>
        match(filters, (field, value) => {
          if (field === 'id') return w.id === value;
          if (field === 'search')
            return (
              folded(w.title).includes(folded(String(value))) ||
              folded(w.latin).includes(folded(String(value)))
            );
          if (field === 'released') return w.released === value;
          if (field === 'developer') return studioId(w.studio) === idOf(value);
          if (field === 'staff') return JSON.stringify(vn(w)).includes(`"${idOf(value)}"`);
          if (field === 'character') return charactersOf(w).some(c => c.id === idOf(value));
          return true;
        }),
      )
      .map(w =>
        String(body.fields).includes('tags.id') && !String(body.fields).includes('tags.name')
          ? { ...vn(w), tags: tagsById(w, works.indexOf(w)) }
          : vn(w),
      );
    return [...known, ...others];
  }
  if (endpoint === 'character')
    return works
      .filter(w => !w.bare)
      .flatMap(w => charactersOf(w).map(c => ({ w, c })))
      .filter(({ w, c }) =>
        match(filters, (field, value) => {
          if (field === 'vn') return w.id === idOf(value);
          if (field === 'id') return c.id === value;
          return field !== 'search' || called(value, c.name, c.original);
        }),
      )
      .map(({ c }) => {
        const all = character(c.id)!;
        // Not by name: the statistics look those up themselves.
        return String(body.fields).includes('traits.name')
          ? all
          : { ...all, age: 20, traits: traitsById(c.id).map(({ id }) => ({ id, spoiler: 0, lie: false })) };
      });
  if (endpoint === 'tag') return tagTerms.filter(t => match(filters, (_, value) => t.id === value));
  if (endpoint === 'trait')
    return [...traits, ...moreTraits].filter(t => match(filters, (_, value) => t.id === value));
  if (endpoint === 'staff')
    return staff
      .filter(s =>
        match(filters, (field, value) =>
          field === 'id'
            ? s.id === value
            : field !== 'search' ||
              called(value, s.name, s.original, ...(s.id === 's900' ? [ALIAS.name, ALIAS.latin] : [])),
        ),
      )
      .map(s => ({
        ...s,
        description: s.id === 's905' ? null : '虛構的製作人員。',
        lang: 'ja',
        gender: null,
        aliases: [
          { aid: Number(s.id.slice(1)), name: s.original, latin: s.name, ismain: true },
          // The first voice works under another name as well.
          ...(s.id === 's900' ? [ALIAS] : []),
        ],
        extlinks:
          s.id === 's905'
            ? [
                { url: 'https://example.com/utane', label: 'ErogameScape' },
                { url: 'https://example.org/utane', label: 'Official website' },
              ]
            : [],
      }));
  if (endpoint === 'producer')
    return [...new Set(works.map(w => w.studio))]
      .filter(n =>
        match(filters, (field, value) =>
          field === 'id' ? studioId(n) === value : field !== 'search' || called(value, n),
        ),
      )
      .map(n => ({
        ...developer(n),
        description: '虛構的品牌。',
        aliases: [],
        lang: 'ja',
        type: 'co',
        extlinks: [],
      }));
  if (endpoint === 'release' && JSON.stringify(filters).includes('"steam"')) {
    const all = [...works.map(w => ({ ...w, title: w.latin, alttitle: w.title })), ...unowned];
    return all
      .filter(w => steam[w.id])
      .filter(w =>
        match(filters, (field, value) =>
          field === 'vn'
            ? w.id === idOf(value)
            : value === 'steam' || (value as unknown[])[1] === steam[w.id],
        ),
      )
      .map(({ id, title, alttitle, released, studio }) => ({
        id: 'r' + steam[id],
        official: true,
        patch: false,
        released,
        extlinks: [{ name: 'steam', id: String(steam[id]) }],
        vns: [
          {
            id,
            rtype: 'complete',
            title,
            alttitle,
            released,
            image: image(coverUrl(id)),
            developers: [developer(studio)],
          },
        ],
      }));
  }
  if (endpoint === 'release') {
    let from = '';
    match(filters, (field, value) => {
      if (field === 'released' && String(value) > from && !from) from = String(value);
      return true;
    });
    if (!from) return [];
    const month = from.slice(0, 7),
      shift = Number(from.slice(5, 7));
    const fresh = calendarTitles.map((title, i) => ({
      id: `v${800000 + shift * 100 + i}`,
      title,
      released: `${month}-${String(((i * 5 + shift) % 27) + 1).padStart(2, '0')}`,
      studio: works[(i * 3) % 36].studio,
    }));
    const owned = works
      .filter(w => !w.bare && w.released.startsWith(month))
      .map(w => ({ id: w.id, title: w.title, released: w.released, studio: w.studio }));
    return [...fresh, ...owned].map((x, i) => ({
      id: `r${i + 1}`,
      title: x.title,
      alttitle: x.title,
      released: x.released,
      producers: [{ name: x.studio, developer: true }],
      vns: [{ id: x.id, rtype: 'complete', title: x.title, alttitle: x.title, image: image(coverUrl(x.id)) }],
    }));
  }
  return [];
}

export class DemoVndb {
  private server!: Server;
  /** While seeding, automatic matching must not race the fixed bindings. */
  offline = false;
  async start(port = 0) {
    this.server = createServer(async (req, res) => {
      if (this.offline) return void res.writeHead(503).end('{}');
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
      if (req.url!.startsWith('/v0/search/persons'))
        return void res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ data: persons }));
      const subject = subjects.find(s => req.url === `/v0/subjects/${s.id}`);
      if (subject)
        return void res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ ...subject, summary: '圣诞节的故事。' }));
      if (req.url!.startsWith('/v0/search/')) {
        const data = req.url!.startsWith('/v0/search/subjects')
          ? subjects.filter(s => called(body.keyword, s.name, s.name_cn))
          : [];
        return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data }));
      }
      if (req.url!.startsWith('/api/storesearch/')) {
        const asked = new URL(req.url!, this.at).searchParams;
        const items = asked.get('cc') === 'US' ? store.filter(g => called(asked.get('term'), g.name)) : [];
        return void res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ items: items.map(g => ({ type: 'app', ...g })) }));
      }
      const all = answer(req.url!.split('/').pop()!, body);
      const size = body.results || 10,
        from = ((body.page || 1) - 1) * size;
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ results: all.slice(from, from + size), more: all.length > from + size }));
    });
    await new Promise<void>(ok => this.server.listen(port, '127.0.0.1', ok));
    return this;
  }
  private get at() {
    return `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
  }
  get url() {
    return this.at + '/kana';
  }
  /** Where Bangumi and Steam's store are stood in for. */
  get others() {
    return this.at;
  }
  async stop() {
    this.server.closeAllConnections();
    await new Promise(ok => this.server.close(ok));
  }
}
