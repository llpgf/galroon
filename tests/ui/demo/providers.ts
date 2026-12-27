// VNDB, Bangumi and Steam for the pictures of the guides: every answer is asked for once and kept in a folder outside
// the repository. What does not belong on a public page is left out of the answers.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';

const AGENT = 'demo-pictures/1.0';
const REAL = {
  '/kana/': 'https://api.vndb.org/kana/',
  '/v0/': 'https://api.bgm.tv/v0/',
  '/api/': 'https://store.steampowered.com/api/',
  '/appreviews/': 'https://store.steampowered.com/appreviews/',
};
/** Pictures come from these places only. */
const PICTURES = ['t.vndb.org', 'lain.bgm.tv', 'shared.akamai.steamstatic.com'];
const ADULT = /sex|virgin|breast|nud(e|ity)|erot|rape|incest|pregnan|nukige|panties|porn|harem/i;
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

/** Leaves out works, tags and traits meant for adults, and hides such pictures of characters. */
function decent(value: any): any {
  if (Array.isArray(value)) return value.filter(fit).map(decent);
  if (!value || typeof value !== 'object') return value;
  const { image } = value;
  const next = Object.fromEntries(Object.entries(value).map(([key, part]) => [key, decent(part)]));
  if (image && typeof image === 'object' && (image.sexual > 0.3 || image.violence > 0.7)) next.image = null;
  return next;
}
function fit(entry: any) {
  if (!entry || typeof entry !== 'object') return true;
  if (entry.sexual === true || entry.category === 'ero' || entry.nsfw === true || entry.minage >= 18)
    return false;
  if ('spoiler' in entry && ADULT.test(entry.name || '')) return false;
  return !('title' in entry && entry.image?.sexual > 0.3);
}
/** The calendar shows whole months of releases: only those for all ages, in the language of the collection. */
const inCalendar = (entry: any) =>
  entry.minage !== null && entry.languages?.some((each: any) => each.lang === 'ja');
/** Core does not ask for all that is needed to judge an answer. */
function ask(endpoint: string, body: any) {
  let fields = String(body.fields || '');
  const add = (field: string) => {
    if (!fields.split(',').includes(field)) fields += `,${field}`;
  };
  for (const [, before] of fields.matchAll(/([\w.]*\bimage)\.url/g)) add(`${before}.sexual`);
  if (/\btags\./.test(fields)) for (const part of ['name', 'category', 'spoiler']) add(`tags.${part}`);
  if (/\btraits\./.test(fields)) for (const part of ['name', 'sexual', 'spoiler']) add(`traits.${part}`);
  if (endpoint === 'release') add('minage');
  if (isCalendar(fields)) add('languages.lang');
  return { ...body, fields };
}

const isCalendar = (fields: string) => /vns\.rtype/.test(fields) && /producers\.developer/.test(fields);

export class Providers {
  private server!: Server;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly folder: string;
  /** Pictures on their way. */
  private loading = 0;
  /** Short texts of our own, by work, in place of those written for the sites. */
  private readonly texts: Map<string, string>;
  constructor(folder: string, texts: Map<string, string>) {
    this.folder = folder;
    this.texts = texts;
    mkdirSync(folder, { recursive: true });
  }
  /** One question at a time, so that nobody is asked too often. */
  private once<T>(work: () => Promise<T>) {
    const next = this.queue.then(work, work);
    this.queue = next.then(
      () => wait(250),
      () => wait(1000),
    );
    return next;
  }
  private async fetched(name: string, url: string, init: RequestInit, together = false): Promise<Buffer> {
    const file = join(this.folder, name);
    if (existsSync(file)) return readFileSync(file);
    const get = async () => {
      if (existsSync(file)) return readFileSync(file);
      for (let tries = 0; ; tries++) {
        const answer = await fetch(url, {
          ...init,
          headers: { ...init.headers, 'User-Agent': AGENT },
          signal: AbortSignal.timeout(30_000),
        });
        if ((answer.status === 429 || answer.status >= 500) && tries < 3) {
          await wait(5000 * (tries + 1));
          continue;
        }
        if (!answer.ok) throw new Error(`${url} → ${answer.status}`);
        const bytes = Buffer.from(await answer.arrayBuffer());
        writeFileSync(file, bytes);
        return bytes;
      }
    };
    return together ? get() : this.once(get);
  }
  async json(path: string, body?: any) {
    const [prefix, site] = Object.entries(REAL).find(([prefix]) => path.startsWith(prefix)) || [];
    if (!prefix || !site) throw new Error(`Nobody to ask for ${path}`);
    const sent = body && (prefix === '/kana/' ? ask(path.slice(prefix.length), body) : body);
    const text = sent && JSON.stringify(sent);
    const name = createHash('sha1')
      .update(path + (text || ''))
      .digest('hex');
    const init = text
      ? { method: 'POST', body: text, headers: { 'Content-Type': 'application/json' } }
      : { headers: {} };
    const answer = decent(
      JSON.parse((await this.fetched(name + '.json', site + path.slice(prefix.length), init)).toString()),
    );
    if (isCalendar(sent?.fields || '')) answer.results = answer.results.filter(inCalendar);
    // A photograph of a real person is not ours to publish.
    if (path.includes('/persons')) for (const person of answer.data || [answer]) person.images = null;
    for (const row of prefix === '/kana/' ? answer.results || [] : []) {
      if ('description' in row) row.description = this.texts.get(row.id) || null;
      // People may have reasons to work under several names; the pictures show one.
      if (row.aliases?.some?.((alias: any) => alias.ismain !== undefined))
        row.aliases = row.aliases.filter((alias: any) => alias.ismain);
    }
    return answer;
  }
  async picture(url: string) {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:' || !PICTURES.includes(hostname)) throw new Error(`No picture from ${url}`);
    this.loading++;
    try {
      return await this.fetched(createHash('sha1').update(url).digest('hex') + '.img', url, {}, true);
    } finally {
      this.loading--;
    }
  }
  /** Until no picture has been on its way for a moment. */
  async settled() {
    for (let still = 0, i = 0; still < 6 && i < 300; i++) {
      await wait(150);
      still = this.loading ? 0 : still + 1;
    }
  }
  async start() {
    this.server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks).toString();
      try {
        const answer = await this.json(request.url!, body ? JSON.parse(body) : undefined);
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer));
      } catch (problem) {
        console.warn(String(problem));
        response.writeHead(502, { 'Content-Type': 'application/json' }).end('{}');
      }
    });
    await new Promise<void>(ok => this.server.listen(0, '127.0.0.1', ok));
    return this;
  }
  get url() {
    return `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
  }
  get env() {
    return {
      GALROON_VNDB_API: this.url + '/kana',
      GALROON_BANGUMI_API: this.url,
      GALROON_STEAM_API: this.url,
      GALROON_DLSITE_API: 'http://127.0.0.1:9',
    };
  }
  async stop() {
    this.server.closeAllConnections();
    await new Promise(ok => this.server.close(ok));
  }
}
