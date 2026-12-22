// Starts the ui_core example on a throwaway data directory.
import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../../..');
export type Session = { url: string; token: string; library_id: string; device_id: string };

export class DemoCore {
  private proc: ChildProcess;
  readonly session: Session;
  private constructor(proc: ChildProcess, session: Session) {
    this.proc = proc;
    this.session = session;
  }
  static async start(
    dir: string,
    env: Record<string, string>,
    port = Number(process.env.GALROON_UI_PORT) || 14830,
  ): Promise<DemoCore> {
    const binary = process.env.GALROON_UI_CORE || resolve(ROOT, 'target/release/examples/ui_core');
    const proc = spawn(binary, [dir, String(port)], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    proc.stderr!.on('data', d => (log = (log + d).slice(-20_000)));
    const session = await new Promise<Session>((ok, fail) => {
      let out = '';
      proc.stdout!.on('data', d => {
        out += d;
        const line = out.split('\n').find(l => l.startsWith('{'));
        if (line) ok(JSON.parse(line));
      });
      proc.once('exit', code => fail(new Error(`Core exited ${code}: ${log}`)));
    });
    const core = new DemoCore(proc, session);
    for (let i = 0; i < 100; i++) {
      if (
        await fetch(`${session.url}/api/health`).then(
          r => r.ok,
          () => false,
        )
      )
        return core;
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error(`Core did not answer: ${log}`);
  }
  async api<T = any>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.session.url}/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${this.session.token}`,
        'X-Galroon-Library': this.session.library_id,
        'X-Galroon-Device': this.session.device_id,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${path} → ${response.status}: ${text}`);
    return text ? JSON.parse(text) : undefined;
  }
  async stop() {
    if (this.proc.exitCode !== null) return;
    const gone = new Promise(ok => this.proc.once('exit', ok));
    this.proc.kill('SIGTERM');
    await gone;
  }
}
