import { api, type Binding, type Plan } from '../../core/api';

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
};
export type BatchCandidates = { managed_root: string | null; items: BatchItem[]; more: boolean };
export type BatchResult = {
  done: { resource_id: string; plan_id: string }[];
  failed: { resource_id: string; title: string; error: string }[];
  stopped: boolean;
};
type Call = <T>(path: string, body?: unknown) => Promise<T>;
/** Core moves nothing while a scan, a match or another move is running. Nothing has happened yet then. */
const isBusy = (e: unknown) => e instanceof Error && /^Pause running tasks/.test(e.message);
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

export const loadBatch = (call: Call = api) => call<BatchCandidates>('/plans/organize/batch');

/**
 * Organize each resource with its own plan: preview, approve the exact digest, execute.
 * One resource failing does not stop the rest. `shouldStop` is checked between resources.
 */
export async function runBatch(
  items: BatchItem[],
  destination: string,
  onProgress: (index: number, item: BatchItem) => void,
  shouldStop: () => boolean = () => false,
  call: Call = api,
  onDone: (planId: string) => void = () => {},
): Promise<BatchResult> {
  const result: BatchResult = { done: [], failed: [], stopped: false };
  for (const [index, item] of items.entries()) {
    if (shouldStop()) {
      result.stopped = true;
      break;
    }
    onProgress(index, item);
    try {
      const plan = await call<Plan>('/plans/organize', { resource_id: item.resource_id, destination });
      await call(`/plans/${encodeURIComponent(plan.id)}/approve`, { digest: plan.digest });
      await call(`/plans/${encodeURIComponent(plan.id)}/execute`, {});
      result.done.push({ resource_id: item.resource_id, plan_id: plan.id });
      onDone(plan.id);
    } catch (e) {
      // Stopped while waiting its turn: it was never started.
      if (isBusy(e) && shouldStop()) {
        result.stopped = true;
        break;
      }
      result.failed.push({ resource_id: item.resource_id, title: item.title, error: message(e) });
    }
  }
  return result;
}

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
      await call(`/plans/${encodeURIComponent(plan.id)}/approve`, { digest: plan.digest });
      await call(`/plans/${encodeURIComponent(plan.id)}/execute`, {});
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
 * The short ids that keep folder names unique on disk are left out; the full path is `item.target`.
 */
export function filingPath(item: Pick<BatchItem, 'target' | 'resource_id'>): string[] {
  const parts = item.target.split('/').filter(part => part !== item.resource_id);
  return parts.map(part => part.replace(/ \[[^[\]]+\]$/, ''));
}
