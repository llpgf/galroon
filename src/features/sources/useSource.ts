import { useCallback, useEffect, useState } from 'react';
import { api, readApi, SessionChangedError } from '../../core/api';
import type { Watch } from './sourceState';

const watchPath = (id: string) => `/roots/${encodeURIComponent(id)}/watch`;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Live watch settings of one source. Saving names the revision that was on screen, so a stale edit is refused. */
export function useWatch(id: string) {
  const [watch, setWatch] = useState<Watch | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let live = true,
      pending = false;
    const read = async () => {
      if (pending) return;
      pending = true;
      try {
        const value = await api<Watch>(watchPath(id));
        if (live) {
          setWatch(value);
          setError('');
        }
      } catch (e) {
        if (live && !(e instanceof SessionChangedError)) setError(message(e));
      } finally {
        pending = false;
      }
    };
    void read();
    const timer = setInterval(() => void read(), 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [id]);
  const save = useCallback(
    async (change: Pick<Watch, 'enabled' | 'exclude' | 'revision'>) => {
      setWatch(await saveWatch(id, change));
    },
    [id],
  );
  return { watch, error, save };
}
export const saveWatch = (id: string, change: Pick<Watch, 'enabled' | 'exclude' | 'revision'>) =>
  api<Watch>(watchPath(id), change);

type Totals = { resources: number; unmatched: number };
/** How much of the collection lives in this source, read again whenever the collection changed. */
export function useSourceTotals(id: string, generation: number) {
  const [totals, setTotals] = useState<Totals | null>(null);
  useEffect(() => {
    const request = new AbortController();
    const count = (status: string) =>
      readApi<{ total: number }>(
        `/resources/page?root_id=${encodeURIComponent(id)}&status=${status}`,
        request.signal,
      ).then(page => page.total);
    Promise.all([count('all'), count('unmatched')])
      .then(([resources, unmatched]) => {
        if (!request.signal.aborted) setTotals({ resources, unmatched });
      })
      // Only a figure: without it the source shows everything else.
      .catch(() => {});
    return () => request.abort();
  }, [id, generation]);
  return totals;
}
