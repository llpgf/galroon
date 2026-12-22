// The desktop app on another computer than Core: folders are opened and copied there, not on the server.
import type { Page } from '@playwright/test';
import type { DemoCore } from './demo/core.ts';
import { ORIGIN } from './stage.ts';

/** Call after `connect`. `paired` puts Core on another machine, so sources need a folder on this computer first. */
export async function actAsPc(page: Page, core: DemoCore, paired = false) {
  await page.addInitScript(
    ({ session, paired }) => {
      const internals = (window as any).__TAURI_INTERNALS__,
        before = internals.invoke;
      const seen = ((window as any).__pc = { revealed: [] as string[], copies: [] as any[] });
      let copy: any = null;
      internals.invoke = async (command: string, args: any) => {
        if (command === 'core_session' && paired) return session;
        if (command === 'reveal_in_folder') return void seen.revealed.push(args.path);
        if (command === 'plugin:dialog|open') return 'D:\\Games';
        if (command === 'local_transfer_start') {
          seen.copies.push(args.request);
          const files = args.request.items.flatMap((item: any) => item.files);
          copy = {
            state: 'copying',
            bytes_done: 0,
            bytes_total: files.reduce((n: number, f: any) => n + f.size, 0),
            current: files[0].source,
            error: null,
            output: null,
          };
          return;
        }
        if (command === 'local_transfer_cancel')
          return void (copy = { ...copy, state: 'cancelled', error: 'Cancelled' });
        if (command === 'local_transfer_status') {
          if (copy?.state !== 'copying') return copy;
          // Two fifths at first, then held there until the page lets it finish.
          const part = (window as any).__finishCopy ? 1 : 0.4;
          copy = { ...copy, bytes_done: Math.round(copy.bytes_total * part) };
          if (part === 1) {
            const { destination, folder } = seen.copies.at(-1);
            copy = { ...copy, state: 'done', output: `${destination}\\${folder}` };
          }
          return copy;
        }
        return before(command, args);
      };
    },
    {
      session: {
        ...core.session,
        remote: true,
        url: 'ipc://core',
        token: '',
        proxy_url: ORIGIN,
        proxy_key: core.session.token,
      },
      paired,
    },
  );
}
