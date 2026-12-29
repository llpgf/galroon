import { api, type Binding, type Plan } from '../../core/api';
import { errorCode } from '../../core/coreText';
import type { Language } from '../../i18n/languages';

export type BatchItem = {
  resource_id: string;
  /** Older Cores leave it out; the type can't be changed from the list then. */
  revision?: number;
  title: string;
  path: string;
  root_label: string;
  work_id: string;
  work_title: string;
  role: Binding['role'];
  files: number;
  bytes: number;
  target: string;
  /** Characters of the longest path inside the library. Older Cores leave it out. */
  length?: number;
};
/** Files of no work. They are filed only when a person picks them, into a folder for such files. */
export type UnmatchedItem = Omit<BatchItem, 'work_id' | 'work_title' | 'role'> & { work_id?: undefined };
/** Windows and some programs cannot open longer paths; the drive or share a folder is opened through takes some. */
const LONG_PATH = 240;
export const isLong = (item: Pick<BatchItem, 'length'>, library: string) =>
  !!item.length && library.length + 1 + item.length > LONG_PATH;
export type BatchCandidates = {
  managed_root: string | null;
  /** How folders are named. Null for a library that was filed under the old names, missing from older Cores. */
  layout?: { version: number; language: Language; chosen: boolean } | null;
  items: BatchItem[];
  more: boolean;
  /** Older Cores leave it out. */
  unmatched?: UnmatchedItem[];
  more_unmatched?: boolean;
  /** Moves that were cut short after some of their files. Older Cores leave it out. */
  unfinished?: Unfinished[];
};
export type Unfinished = { plan_id: string; title: string; kind: string };
export type BatchResult = {
  /** `left`: old folders that now hold nothing but system files. */
  done: { resource_id: string; plan_id: string; left?: string[] }[];
  /** `part`: some of its files are in the new place already, and its plan has to be finished. */
  failed: { resource_id: string; title: string; error: string; part?: boolean }[];
  stopped: boolean;
};
type Call = <T>(path: string, body?: unknown) => Promise<T>;
/** Core moves nothing while a scan, a match or another move is running. Nothing has happened yet then. */
const isBusy = (e: unknown) => errorCode(e) === 'tasks_running';
/** Waits for running tasks instead of failing on them, until `giveUp` says otherwise. */
export function patiently(
  call: Call,
  giveUp: () => boolean,
  onWait: (waiting: boolean) => void,
  pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 2000)),
): Call {
  return async <T>(path: string, body?: unknown): Promise<T> => {
    for (let waited = false; ; waited = true) {
      try {
        const answer = await call<T>(path, body);
        if (waited) onWait(false);
        return answer;
      } catch (e) {
        if (!isBusy(e) || giveUp()) throw e;
        onWait(true);
        await pause();
      }
    }
  };
}
const PATIENCE_MS = 20_000;
/** For a single step a person is watching: a short task that is in the way is waited for, a long one is reported. */
export const whenIdle: Call = (path, body) => {
  const until = Date.now() + PATIENCE_MS;
  return patiently(
    api,
    () => Date.now() > until,
    () => {},
  )(path, body);
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

class MoveFailed extends Error {
  constructor(
    message: string,
    readonly part: boolean,
  ) {
    super(message);
  }
}
/** Core answers a plan that could not move every file as it answers any other, so the answer says how it went. */
async function execute(call: Call, id: string) {
  const at = `/plans/${encodeURIComponent(id)}`;
  const { failed, state, left } = await call<{ failed?: number; state?: string; left?: string[] }>(
    `${at}/execute`,
    {},
  );
  if (!failed) return left?.length ? { left } : {};
  const plan = await call<Plan>(at);
  throw new MoveFailed(plan.operations.find(o => o.error)?.error || state || '', state === 'partial');
}

/** `language` names the folders until one is chosen for the collection. */
export const loadBatch = (language?: string, call: Call = api) =>
  call<BatchCandidates>(
    '/plans/organize/batch' + (language ? '?language=' + encodeURIComponent(language) : ''),
  );

type Named = Pick<BatchItem, 'resource_id' | 'title'>;
/** One after another. One failing does not stop the rest; `shouldStop` is checked in between. */
async function oneByOne<T extends Named>(
  items: T[],
  move: (item: T) => Promise<{ plan_id: string; left?: string[] }>,
  onProgress: (index: number, item: T) => void,
  shouldStop: () => boolean,
  onDone: (planId: string) => void,
): Promise<BatchResult> {
  const result: BatchResult = { done: [], failed: [], stopped: false };
  for (const [index, item] of items.entries()) {
    if (shouldStop()) {
      result.stopped = true;
      break;
    }
    onProgress(index, item);
    try {
      const done = await move(item);
      result.done.push({ resource_id: item.resource_id, ...done });
      onDone(done.plan_id);
    } catch (e) {
      // Stopped while waiting its turn: it was never started.
      if (isBusy(e) && shouldStop()) {
        result.stopped = true;
        break;
      }
      result.failed.push({
        resource_id: item.resource_id,
        title: item.title,
        error: message(e),
        ...(e instanceof MoveFailed && e.part && { part: true }),
      });
    }
  }
  return result;
}
/** Organize each resource with its own plan: preview, approve the exact digest, execute. */
export const runBatch = (
  items: (BatchItem | UnmatchedItem)[],
  destination: string,
  onProgress: (index: number, item: Named) => void,
  shouldStop: () => boolean = () => false,
  call: Call = api,
  onDone: (planId: string) => void = () => {},
  /** Read and compare every byte, also where Core can tell files apart without. */
  readAll = false,
  /** The language of the folders. Core keeps the first one it is given. */
  language?: string,
) =>
  oneByOne(
    items,
    async item => {
      const plan = await call<Plan>('/plans/organize', {
        resource_id: item.resource_id,
        destination,
        ...(readAll && { read_all: true }),
        ...(language && { language }),
        ...(!item.work_id && { unmatched: true }),
      });
      await call(`/plans/${encodeURIComponent(plan.id)}/approve`, { digest: plan.digest });
      return { plan_id: plan.id, ...(await execute(call, plan.id)) };
    },
    onProgress,
    shouldStop,
    onDone,
  );
/** Go on with moves that were cut short: the same approved plans, of which Core skips what has moved already. */
export const finishMoves = (
  moves: Unfinished[],
  onProgress: (index: number, item: Named) => void,
  shouldStop: () => boolean = () => false,
  call: Call = api,
  onDone: (planId: string) => void = () => {},
) =>
  oneByOne(
    moves.map(({ plan_id, title }) => ({ resource_id: plan_id, title })),
    async ({ resource_id: plan_id }) => ({ plan_id, ...(await execute(call, plan_id)) }),
    onProgress,
    shouldStop,
    onDone,
  );

/** Only size and time could be compared, which a person has to see before the files move. */
export const UNDO_ALONE = 'undo_alone';
/** Undo a finished batch, newest move first. Each undo is its own reviewed plan, approved and executed in turn. */
export async function undoBatch(
  planIds: string[],
  onProgress: (index: number) => void,
  call: Call = api,
): Promise<{ undone: string[]; failed: { plan_id: string; error: string }[] }> {
  const undone: string[] = [],
    failed: { plan_id: string; error: string }[] = [];
  for (const [index, id] of [...planIds].reverse().entries()) {
    onProgress(index);
    try {
      const prepared = await call<{ id: string }>(`/plans/${encodeURIComponent(id)}/undo`, {});
      const plan = await call<Plan>(`/plans/${encodeURIComponent(prepared.id)}`);
      if (plan.items?.some(moved => moved.loose)) throw new Error(UNDO_ALONE);
      await call(`/plans/${encodeURIComponent(plan.id)}/approve`, { digest: plan.digest });
      await execute(call, plan.id);
      undone.push(id);
    } catch (e) {
      failed.push({ plan_id: id, error: message(e) });
    }
  }
  return { undone, failed };
}

/** Group the list by work for display, keeping the server's order. */
export function byWork(items: BatchItem[]): { work_id: string; work_title: string; items: BatchItem[] }[] {
  const groups: { work_id: string; work_title: string; items: BatchItem[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last?.work_id === item.work_id) last.items.push(item);
    else groups.push({ work_id: item.work_id, work_title: item.work_title, items: [item] });
  }
  return groups;
}

/**
 * Where a part will go, as folder names a person reads: the work's folder, the folder for its type, its own name.
 * The short ids that the old folder names have are left out; the full path is `item.target`.
 */
export function filingPath(item: Pick<BatchItem, 'target' | 'resource_id'>, plain = false): string[] {
  if (plain) return item.target.split('/');
  const parts = item.target.split('/').filter(part => part !== item.resource_id);
  return parts.map(part => part.replace(/ \[[^[\]]+\]$/, ''));
}
