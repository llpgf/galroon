import type { Plan } from '../../core/api';

const folderOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
function shared(paths: string[]): string {
  let prefix = paths[0] ?? '';
  for (const path of paths) {
    let n = 0;
    while (n < prefix.length && prefix[n] === path[n]) n++;
    prefix = prefix.slice(0, n);
  }
  return folderOf(prefix);
}
export type PlanFile = { id: string; size: number; from: string; to: string; error: string };
/**
 * A plan as a person reads it: the folder everything leaves, the folder everything goes to, and each file by the
 * part of its path that differs. Joining `source` and `from`, or `target` and `to`, gives the exact path back.
 * Files with a problem come first.
 */
export function planLayout(plan: Pick<Plan, 'items' | 'operations'>) {
  const source = shared(plan.items.map(item => folderOf(item.source))),
    target = shared(plan.items.map(item => folderOf(item.target)));
  const errors = new Map((plan.operations || []).map(o => [o.id, o.error]));
  const files: PlanFile[] = plan.items.map(item => ({
    id: item.id,
    size: item.size,
    from: item.source.slice(source.length),
    to: item.target.slice(target.length),
    error: errors.get(item.id) || '',
  }));
  return {
    source,
    target,
    files: [...files.filter(f => f.error), ...files.filter(f => !f.error)],
    failed: files.filter(f => f.error).length,
    bytes: plan.items.reduce((n, item) => n + item.size, 0),
  };
}
