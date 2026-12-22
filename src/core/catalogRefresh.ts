import {
  api,
  ApiRequestError,
  type Root,
  type Plan,
  type Isolated,
  type AccessIdentity,
  type CollectionContext,
  type Work,
} from './api';
import type { JobPage } from '../features/activity/JobHistory';
import type { CatalogChange } from './catalogPolling';
export async function readCatalogView(target: string | null) {
  const access = await api<AccessIdentity>('/access/me');
  const [roots, jobs, plans, isolated, changes, context, summary, work] = await Promise.all([
    api<Root[]>('/roots'),
    api<JobPage>('/jobs?paged=true'),
    access.can_write ? api<Plan[]>('/plans') : Promise.resolve([]),
    access.can_write ? api<Isolated[]>('/quarantine') : Promise.resolve([]),
    api<CatalogChange>('/changes'),
    api<CollectionContext>('/context'),
    api<{ works: number; unassigned: number; resources?: number; revision: number }>('/dashboard'),
    target
      ? api<Work>(`/works/${encodeURIComponent(target)}`).catch(e => {
          if (e instanceof ApiRequestError && e.code === 'work_not_found') return null;
          throw e;
        })
      : Promise.resolve(undefined),
  ]);
  return { roots, jobs, plans, isolated, access, changes, context, summary, work };
}
/** Wraps a read so only the most recently started call delivers its result; an older call that
 * finishes later resolves to undefined instead of overwriting newer data. */
export function latestOnly<A extends unknown[], T>(read: (...args: A) => Promise<T>) {
  let started = 0;
  return async (...args: A): Promise<T | undefined> => {
    const seq = ++started;
    const value = await read(...args);
    return seq === started ? value : undefined;
  };
}
