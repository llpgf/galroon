// VNDB, Bangumi and Steam for the pictures of the guides: every answer is asked for once and kept in a folder outside
// the repository. Select examples in known.ts and keep source metadata intact.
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
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

export class Providers {
  private server!: Server;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly folder: string;
  /** Pictures on their way. */
  private loading = 0;
  /** Short texts of our own, by work, in place of those written for the sites. */
  private readonly texts: Map<string, string>;
  private readonly sites: Record<string, string>;
  constructor(folder: string, texts: Map<string, string>, sites: Record<string, string> = REAL) {
    this.sites = sites;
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
    const [prefix, site] = Object.entries(this.sites).find(([prefix]) => path.startsWith(prefix)) || [];
    if (!prefix || !site) throw new Error(`Nobody to ask for ${path}`);
    const text = body && JSON.stringify(body);
    const name = createHash('sha1')
      .update(path + (text || ''))
      .digest('hex');
    const init = text
      ? { method: 'POST', body: text, headers: { 'Content-Type': 'application/json' } }
      : { headers: {} };
    const answer = JSON.parse(
      (await this.fetched(name + '.json', site + path.slice(prefix.length), init)).toString(),
    );
    if (path === '/kana/vn') {
      for (const row of answer.results) {
        const description = this.texts.get(row.id);
        if (description !== undefined && 'description' in row) row.description = description;
      }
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
