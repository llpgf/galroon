// The way in from outside the home, set up as the owner does it: the released program, its owner commands, and
// something in front of it that has a certificate and passes requests on, like Tailscale or a tunnel.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import type { Browser } from '@playwright/test';
import { ROOT as REPOSITORY } from './demo/core.ts';
import { seed } from './demo/seed.ts';
import { DemoVndb } from './demo/vndb.ts';
import { paint, ROOT } from './stage.ts';

export const HOST = 'nas.example-tailnet.ts.net';
export const PASSWORD = 'a password only for this test';
const CORE = process.env.GALROON_CORE || resolve(REPOSITORY, 'target/release/galroon-core');
const LOOPBACK = Number(process.env.GALROON_UI_OUTSIDE_PORT) || 14861,
  REMOTE = LOOPBACK + 1;

/** What the authenticator app shows, `steps` half minutes from now. */
export function codeFrom(key: string, steps = 0) {
  const bits = [...key]
    .map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const secret = Buffer.from(bits.match(/.{8}/g)!.map(byte => parseInt(byte, 2)));
  const time = Buffer.alloc(8);
  time.writeBigInt64BE(BigInt(Math.floor(Date.now() / 30_000) + steps));
  const tag = createHmac('sha1', secret).update(time).digest();
  const at = tag[19] & 15;
  return String((tag.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
export type Outside = {
  /** Where the program with the certificate listens on this computer. */
  port: number;
  /** The key in the owner's phone. */
  key: string;
  owner: (...args: string[]) => string;
  /** The same collection at home. */
  home: string;
  stop: () => Promise<void>;
};
export async function goOutside(browser: Browser): Promise<Outside> {
  const base = join(ROOT, 'outside'),
    state = join(base, 'state'),
    control = join(base, 'control');
  rmSync(base, { recursive: true, force: true });
  await seed(state, join(base, 'NAS/Galgame'));
  await paint(browser);
  const vndb = await new DemoVndb().start();
  const where = ['--data-dir', state, '--control-dir', control];
  const owner = (...args: string[]) =>
    execFileSync(CORE, ['owner', ...args, ...where], { input: PASSWORD + '\n', encoding: 'utf8' });
  let core: ChildProcess;
  const start = async () => {
    core = spawn(CORE, ['serve', ...where, '--loopback-port', String(LOOPBACK)], {
      env: {
        ...process.env,
        GALROON_WEB_DIR: resolve(REPOSITORY, 'dist'),
        GALROON_VNDB_API: vndb.url,
        GALROON_BANGUMI_API: vndb.others,
        GALROON_DLSITE_API: 'http://127.0.0.1:9',
        GALROON_STEAM_API: vndb.others,
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    for (let i = 0; i < 100; i++) {
      const answered = await fetch(`http://127.0.0.1:${LOOPBACK}/api/health`).then(
        r => r.ok,
        () => false,
      );
      if (answered) return;
      await new Promise(done => setTimeout(done, 100));
    }
    throw new Error('Core did not answer');
  };
  const quit = async () => {
    const gone = new Promise(done => core.once('exit', done));
    core.kill('SIGTERM');
    await gone;
  };
  await start();
  owner('setup');
  const key = /into it: ([A-Z2-7]{32})/.exec(owner('second-factor', 'start'))![1];
  // The code before the current one still counts, which leaves the current one for signing in.
  owner('second-factor', 'confirm', codeFrom(key, -1));
  owner('remote', 'set', '--hostname', HOST, '--port', String(REMOTE), '--enable');
  await quit();
  await start();
  const front = await inFront(base);
  return {
    port: (front.address() as AddressInfo).port,
    key,
    owner,
    home: `http://127.0.0.1:${LOOPBACK}`,
    stop: async () => {
      front.closeAllConnections();
      front.close();
      await quit();
      await vndb.stop();
    },
  };
}
async function inFront(base: string): Promise<Server> {
  const [key, cert] = [join(base, 'front.key'), join(base, 'front.crt')];
  mkdirSync(base, { recursive: true });
  const subject = ['-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST}`];
  const files = ['-keyout', key, '-out', cert];
  const kind = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2'];
  execFileSync('openssl', ['req', '-x509', ...kind, ...subject, ...files], { stdio: 'ignore' });
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (from, to) => {
    const headers = { ...from.headers, 'x-forwarded-for': '203.0.113.20', 'x-forwarded-proto': 'https' };
    const onward = request(
      { host: '127.0.0.1', port: REMOTE, method: from.method, path: from.url, headers },
      answer => {
        to.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(to);
      },
    );
    onward.on('error', () => to.destroy());
    from.pipe(onward);
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  return server;
}
