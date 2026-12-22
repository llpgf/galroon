import { api, type Binding, type Plan } from '../../core/api';

export type BatchItem = {
  resource_id: string;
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
    } catch (e) {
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
