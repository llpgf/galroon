// Films a page for the guides: a drawn pointer, the keys that are pressed, and a GIF at the end. Needs ffmpeg.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CDPSession, Locator, Page } from '@playwright/test';

/** A browser without a window has no pointer, so one is drawn. It stays above dialogs, which are in the top layer. */
export async function drawPointer(page: Page) {
  await page.addInitScript(() => {
    const layer = document.createElement('div');
    layer.popover = 'manual';
    layer.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 2l15 11.5-7 1 4 7.5-3 1.500-4-7.700-5 5z" fill="#fff" stroke="#111" stroke-width="1.500" stroke-linejoin="round"/></svg><span></span>`;
    layer.style.cssText =
      'position:fixed;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;background:none;pointer-events:none;overflow:hidden';
    const [arrow, keys] = layer.children as unknown as [SVGElement, HTMLElement];
    arrow.style.cssText = 'position:absolute;left:-40px;top:0;transform-origin:4px 2px;transition:scale .12s';
    keys.style.cssText =
      'position:absolute;left:50%;bottom:34px;translate:-50% 0;padding:9px 18px;border-radius:10px;background:#111c;color:#fff;font:600 19px system-ui;box-shadow:0 0 0 1px #fff4;opacity:0;transition:opacity .15s';
    const raise = () => {
      if (!document.body) return;
      if (!layer.isConnected) document.body.append(layer);
      if (layer.matches(':popover-open')) layer.hidePopover();
      layer.showPopover();
    };
    addEventListener('DOMContentLoaded', () => {
      raise();
      let open = 0;
      setInterval(() => {
        const now = document.querySelectorAll('dialog[open]').length;
        if (now !== open || !layer.isConnected) raise();
        open = now;
      }, 60);
    });
    const follow = (e: MouseEvent) => {
      arrow.style.left = `${e.clientX - 4}px`;
      arrow.style.top = `${e.clientY - 2}px`;
    };
    addEventListener('mousemove', follow, true);
    addEventListener('mousedown', () => (arrow.style.scale = '.8'), true);
    addEventListener('mouseup', () => (arrow.style.scale = '1'), true);
    (window as any).__keys = (text: string) => {
      if (text) keys.textContent = text;
      keys.style.opacity = text ? '1' : '0';
    };
  });
}

export class Recorder {
  private frames: { at: number; png: Buffer }[] = [];
  /** Pictures come only when something changes, so the one that ends a pause has come before it ends. */
  private latest?: Buffer;
  private rolling = false;
  /** Seconds left out so far, and when the current pause began. */
  private skipped = 0;
  private pausedAt = 0;
  private place = { x: 560, y: 420 };
  readonly page: Page;
  private readonly cdp: CDPSession;
  private constructor(page: Page, cdp: CDPSession) {
    this.page = page;
    this.cdp = cdp;
  }

  static async on(page: Page) {
    const cdp = await page.context().newCDPSession(page);
    const recorder = new Recorder(page, cdp);
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      recorder.latest = Buffer.from(data, 'base64');
      if (recorder.rolling)
        recorder.frames.push({ at: metadata.timestamp! - recorder.skipped, png: recorder.latest });
      void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'png' });
    return recorder;
  }
  roll() {
    const now = Date.now() / 1000;
    if (this.pausedAt) this.skipped += now - this.pausedAt;
    this.pausedAt = 0;
    if (this.latest) this.frames.push({ at: now - this.skipped, png: this.latest });
    this.rolling = true;
  }
  /** Leaves out what `wait` takes, such as a download. The guides say that waiting is cut. */
  async cut(wait: () => Promise<unknown>) {
    this.rolling = false;
    this.pausedAt = Date.now() / 1000;
    await wait();
    await this.rest(250);
    this.roll();
  }
  rest = (ms: number) => this.page.waitForTimeout(ms);

  async point(target: Locator) {
    await target.scrollIntoViewIfNeeded();
    // A page that is still scrolling would move the target away from under the pointer.
    let box = (await target.boundingBox())!;
    for (let still = 0; still < 3; ) {
      await this.rest(50);
      const now = (await target.boundingBox())!;
      still = now.x === box.x && now.y === box.y ? still + 1 : 0;
      box = now;
    }
    const from = this.place,
      to = { x: box.x + Math.min(box.width / 2, 160), y: box.y + box.height / 2 };
    const steps = Math.max(10, Math.min(28, Math.round(Math.hypot(to.x - from.x, to.y - from.y) / 24)));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps,
        eased = t * t * (3 - 2 * t);
      await this.page.mouse.move(from.x + (to.x - from.x) * eased, from.y + (to.y - from.y) * eased);
      await this.rest(14);
    }
    this.place = to;
  }
  async click(target: Locator, after = 700) {
    await this.point(target);
    await this.rest(180);
    await this.page.mouse.down();
    await this.rest(90);
    await this.page.mouse.up();
    await this.rest(after);
  }
  async type(text: string, pace = 110) {
    for (const letter of text) {
      await this.page.keyboard.type(letter);
      await this.rest(pace);
    }
  }
  /** Presses a key and shows its name for a moment. */
  async key(press: string, label: string, after = 700) {
    const show = (text: string) => this.page.evaluate(t => (window as any).__keys(t), text);
    await show(label);
    await this.rest(450);
    await this.page.keyboard.press(press);
    await this.rest(550);
    await show('');
    await this.rest(after);
  }
  async scroll(by: number, ms = 900) {
    const steps = Math.round(ms / 30);
    for (let i = 0; i < steps; i++) {
      await this.page.mouse.wheel(0, by / steps);
      await this.rest(30);
    }
  }

  async save(file: string, work: string, { fps = 8, hold = 1.6 } = {}) {
    this.rolling = false;
    await this.cdp.send('Page.stopScreencast');
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    const lines = this.frames.flatMap(({ at, png }, i) => {
      const name = join(work, `${String(i).padStart(5, '0')}.png`);
      writeFileSync(name, png);
      const next = this.frames[i + 1]?.at ?? at + hold;
      return [`file '${name}'`, `duration ${Math.max(0.001, next - at).toFixed(4)}`];
    });
    writeFileSync(join(work, 'list.txt'), [...lines, lines.at(-2)].join('\n'));
    // The dots of an ordered dither stay in place, so soft backgrounds have no blotches and still parts do not flicker.
    const palette =
      `fps=${fps},split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];` +
      `[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`;
    execFileSync('ffmpeg', [
      ...['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', join(work, 'list.txt')],
      ...['-vf', palette, '-loop', '0', file],
    ]);
    rmSync(work, { recursive: true, force: true });
  }
}
