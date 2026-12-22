import { useContext, useEffect, useState } from 'react';
import { readApi, type Work, type Resource, type Edition } from '../../core/api';
import { CatalogGenerationContext } from '../../core/useOwnedWorks';
export type WorkEditionSummary = Omit<Edition, 'work_ids'> & { work_id: string; work_count: number };
export type WorkAssets = {
  work: Work;
  resources: Resource[];
  editions: WorkEditionSummary[];
  revision: number;
  library_id: string;
};
export function useWorkAssets(work: Work, enabled = true) {
  const generation = useContext(CatalogGenerationContext),
    [attempt, setAttempt] = useState(0),
    key = JSON.stringify([work.id, work.revision, generation, attempt]);
  const [state, setState] = useState<{
    key: string;
    work: string;
    data: WorkAssets | null;
    error: string;
  } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void readApi<WorkAssets>(`/works/${encodeURIComponent(work.id)}/assets`, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setState({ key, work: work.id, data, error: '' });
      })
      .catch(e => {
        if (!controller.signal.aborted)
          setState({ key, work: work.id, data: null, error: e instanceof Error ? e.message : String(e) });
      });
    return () => controller.abort();
  }, [enabled, key, work.id]);
  // While a newer read is under way the files stay on screen; only another work starts from nothing.
  const current = enabled && state?.work === work.id ? state : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? '',
    loading: enabled && !current,
    reload: () => setAttempt(n => n + 1),
  };
}
