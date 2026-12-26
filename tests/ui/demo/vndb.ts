// A tiny offline stand-in for api.vndb.org/kana that knows only the demo collection.
import { createServer, type Server } from 'node:http';
import { calendarTitles, charactersOf, staff, traits, unowned, works, type DemoWork } from './catalog.ts';

export const coverUrl = (id: string) => `https://t.vndb.org/cv/${id.slice(-2)}/${id.replace(/\D/g, '')}.jpg`;
export const portraitUrl = (id: string) =>
  `https://t.vndb.org/ch/${id.slice(-2).replace(/\D/, '0')}/${id.replace(/\D/g, '')}.jpg`;
const image = (url: string) => ({ url, sexual: 0, violence: 0 });
const studioId = (name: string) => `p${500 + [...new Set(works.map(w => w.studio))].indexOf(name)}`;
const developer = (name: string) => ({ id: studioId(name), name, original: null });

function vn(work: DemoWork, n = works.indexOf(work)) {
  const cast = charactersOf(work);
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
    description: work.description,
    released: work.released,
    image: image(coverUrl(work.id)),
    developers: [developer(work.studio)],
    tags: work.tags.map((name, i) => ({ id: `g${100 + i}`, name, spoiler: 0, lie: false })),
    staff: staff
      .filter(s => s.role !== 'voice')
      .map(s => ({
        id: s.id,
        aid: Number(s.id.slice(1)),
        name: s.name,
        original: s.original,
        role: s.role,
        eid: null,
        note: s.note || null,
      })),
    va: cast.map(c => {
      const s = staff.find(x => x.id === c.staff)!;
      return {
        staff: { id: s.id, aid: Number(s.id.slice(1)), name: s.name, original: s.original },
        note: null,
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
        image: image(portraitUrl(c.id)),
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

function answer(endpoint: string, body: any): unknown[] {
  const filters = body.filters as Filter;
  if (endpoint === 'vn') {
    const others = unowned
      .filter(w =>
        match(filters, (field, value) =>
          field === 'id'
            ? w.id === value
            : field === 'search' && folded(w.alttitle).includes(folded(String(value))),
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
      .map(w => vn(w));
    return [...known, ...others];
  }
  if (endpoint === 'character')
    return works
      .filter(w => !w.bare)
      .flatMap(w => charactersOf(w).map(c => ({ w, c })))
      .filter(({ w, c }) =>
        match(filters, (field, value) =>
          field === 'vn' ? w.id === idOf(value) : field === 'id' ? c.id === value : true,
        ),
      )
      .map(({ c }) => character(c.id)!);
  if (endpoint === 'staff')
    return staff
      .filter(s => match(filters, (field, value) => field !== 'id' || s.id === value))
      .map(s => ({
        ...s,
        description: '虛構的製作人員。',
        lang: 'ja',
        gender: null,
        aliases: [
          { aid: Number(s.id.slice(1)), name: s.original, latin: s.name, ismain: true },
          // The first voice works under another name as well.
          ...(s.id === 's900' ? [{ aid: 1900, name: '佐藤 詩乃', latin: 'Satou Shino', ismain: false }] : []),
        ],
        extlinks: [],
      }));
  if (endpoint === 'producer')
    return [...new Set(works.map(w => w.studio))]
      .filter(n => match(filters, (field, value) => field !== 'id' || studioId(n) === value))
      .map(n => ({
        ...developer(n),
        description: '虛構的品牌。',
        aliases: [],
        lang: 'ja',
        type: 'co',
        extlinks: [],
      }));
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
      const body = JSON.parse(Buffer.concat(chunks).toString() || '{}'),
        all = answer(req.url!.split('/').pop()!, body);
      const size = body.results || 10,
        from = ((body.page || 1) - 1) * size;
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ results: all.slice(from, from + size), more: all.length > from + size }));
    });
    await new Promise<void>(ok => this.server.listen(port, '127.0.0.1', ok));
    return this;
  }
  get url() {
    return `http://127.0.0.1:${(this.server.address() as { port: number }).port}/kana`;
  }
  async stop() {
    this.server.closeAllConnections();
    await new Promise(ok => this.server.close(ok));
  }
}
