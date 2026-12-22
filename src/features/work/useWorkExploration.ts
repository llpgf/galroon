import { useContext } from 'react';
import { CatalogGenerationContext } from '../../core/useOwnedWorks';
import { useEffect, useState } from 'react';
import { readApi } from '../../core/api';
import type { Exploration } from './exploration';
/**
 * What VNDB knows around one work. A catalog change or a relationship edit reads it again behind what is on
 * screen; an answer that includes spoilers never stays once they are hidden again.
 */
export function useWorkExploration(path: string, spoilers: boolean, revision: number, active = true) {
  const catalogGeneration = useContext(CatalogGenerationContext);
  const scope = JSON.stringify([path, spoilers, revision, catalogGeneration]);
  const [response, setResponse] = useState<{
    scope: string;
    path: string;
    spoilers: boolean;
    value: Exploration;
  } | null>(null);
  const [state, setState] = useState({ scope, loading: true, error: '' }),
    [request, setRequest] = useState({ scope, attempt: 0 });
  const refresh = request.scope === scope && request.attempt > 0;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setState({ scope, loading: true, error: '' });
    void readApi<Exploration>(
      `${path}?spoilers=${spoilers}${refresh ? '&refresh=true' : ''}`,
      controller.signal,
    )
      .then(value => {
        if (!controller.signal.aborted) setResponse({ scope, path, spoilers, value });
      })
      .catch(e => {
        if (!controller.signal.aborted)
          setState({ scope, loading: false, error: e instanceof Error ? e.message : String(e) });
      })
      .finally(() => {
        if (!controller.signal.aborted) setState(previous => ({ ...previous, loading: false }));
      });
    return () => controller.abort();
  }, [scope, request, active]);
  const shown =
    response && response.path === path && (spoilers || !response.spoilers) ? response.value : null;
  return {
    data: shown,
    loading: active && (state.scope !== scope || state.loading),
    error: state.scope === scope ? state.error : '',
    refresh: () =>
      setRequest(previous => ({ scope, attempt: previous.scope === scope ? previous.attempt + 1 : 1 })),
    attempt: request.scope === scope ? request.attempt : 0,
  };
}
