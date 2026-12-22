import { useRef } from 'react';
import type { Work } from '../../core/api';
import { useOwnedWorks } from '../../core/useOwnedWorks';

/**
 * Which VNDB works are in the collection. The last answer stands while a newer one is on its way, so a list that
 * grows keeps everything it already shows; works not looked up yet are simply not marked.
 */
export function useKnownWorks(ids: string[], active = true) {
  const state = useOwnedWorks(ids, active);
  const last = useRef<{ ids: Set<string>; works: Map<string, Work> }>({ ids: new Set(), works: new Map() });
  const seen = useRef<Work[] | null>(null);
  if (!state.loading && !state.error && seen.current !== state.works) {
    seen.current = state.works;
    last.current = {
      ids: new Set(ids),
      works: new Map(state.works.flatMap(work => (work.vndb_id ? [[work.vndb_id, work]] : []))),
    };
  }
  const { ids: checked, works } = last.current;
  return {
    owned: (id: string) => works.get(id),
    checked: (id: string) => checked.has(id),
    loading: state.loading,
    error: state.error,
    retry: state.retry,
  };
}
