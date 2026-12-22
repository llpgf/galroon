import { ApiRequestError, api, type Work } from './api';

type Fields = Partial<Pick<Work, 'status' | 'favorite' | 'notes' | 'personal_rating'>>;
/** What the person had in front of them: the revision, and the fields they are about to change. */
export type SeenWork = Pick<Work, 'id' | 'revision'> & Fields;

const running = new Map<string, Promise<unknown>>();
const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);

/**
 * Saves a small change to a work. Core refuses a change made from an older revision. That matters when someone else
 * changed the same field, but not when a rating was saved a moment before the notes: then the change is sent again
 * from the current revision. Changes to one work are sent one after another.
 */
export function editWork(seen: SeenWork, patch: Fields): Promise<void> {
  const path = `/works/${encodeURIComponent(seen.id)}`;
  const send = (revision: number) =>
    'personal_rating' in patch
      ? api('/vndb_sync/rating', { work_id: seen.id, revision, rating: patch.personal_rating })
      : api(path, { revision, ...patch });
  const change = (async () => {
    await running.get(seen.id)?.catch(() => {});
    try {
      await send(seen.revision);
    } catch (error) {
      if (!(error instanceof ApiRequestError) || error.code !== 'revision_conflict') throw error;
      const now = await api<Work>(path);
      const fields = Object.keys(patch) as (keyof Fields)[];
      if (fields.every(field => same(now[field], patch[field]))) return;
      if (!fields.every(field => same(now[field], seen[field]))) throw error;
      await send(now.revision);
    }
  })();
  running.set(seen.id, change);
  const settled = () => {
    if (running.get(seen.id) === change) running.delete(seen.id);
  };
  change.then(settled, settled);
  return change;
}
