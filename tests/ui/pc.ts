// The desktop app on another computer than Core: folders are opened and copied there, not on the server.
import type { Page } from '@playwright/test';
import type { DemoCore } from './demo/core.ts';
import { ORIGIN } from './stage.ts';

/** Something this computer already holds, as the desktop app would find it. */
export type Held = {
  work: string;
  title: string;
  folder: string;
  bytes: number;
  copied: number;
  state?: 'present' | 'away' | 'gone';
  changed_names?: string[];
};
/** Call after `connect`. `paired` puts Core on another machine, so sources need a folder on this computer first. */
export async function actAsPc(page: Page, core: DemoCore, paired = false, held: Held[] = []) {
  await page.addInitScript(
    ({ session, paired, held }) => {
      const internals = (window as any).__TAURI_INTERNALS__,
        before = internals.invoke;
      const seen = ((window as any).__pc = { revealed: [] as string[], copies: [] as any[] });
      let copy: any = null;
      const GB = 1024 ** 3;
      let here: any[] = held.map((entry, i) => ({
        id: 'held-' + i,
        state: 'present',
        changed: entry.changed_names?.length || 0,
        changed_names: [],
        free: (/^D/.test(entry.folder) ? 212 : 64) * GB,
        ...entry,
      }));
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
            const { work, title } = seen.copies.at(-1).about;
            here.unshift({
              id: 'copied-' + seen.copies.length,
              work,
              title,
              folder: copy.output,
              bytes: copy.bytes_total,
              copied: Math.floor(Date.now() / 1000),
              state: 'present',
              changed: 0,
              changed_names: [],
              free: 200 * GB,
            });
          }
          return copy;
        }
        if (command === 'local_copies')
          return here.filter(entry => !args.work || entry.work === args.work).map(entry => ({ ...entry }));
        if (command === 'local_space') return (/^D/.test(args.folder) ? 212 : 64) * GB;
        if (command === 'local_copy_remove' && (window as any).__busyFolder) throw 'COPY_STILL_THERE';
        if (command === 'local_copy_remove' || command === 'local_copy_forget')
          return void (here = here.filter(entry => entry.id !== args.id));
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
      held,
    },
  );
}
