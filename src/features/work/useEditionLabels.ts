import { useEffect, useState } from 'react';
import { resolveEditionLabels } from './editionLabels';
export function useEditionLabels(ids: string[], allowMissing = false, generation: unknown = 0) {
  const [attempt, setAttempt] = useState(0),
    key = JSON.stringify([[...new Set(ids)].sort(), attempt, allowMissing, generation]);
  const [state, setState] = useState<{ key: string; labels: Record<string, string>; error: string } | null>(
    null,
  );
  useEffect(() => {
    const controller = new AbortController();
    void resolveEditionLabels(JSON.parse(key)[0], controller.signal, allowMissing)
      .then(labels => {
        if (!controller.signal.aborted) setState({ key, labels, error: '' });
      })
      .catch(e => {
        if (!controller.signal.aborted)
          setState({ key, labels: {}, error: e instanceof Error ? e.message : String(e) });
      });
    return () => controller.abort();
  }, [key]);
  const current = state?.key === key;
  return {
    labels: current ? state.labels : {},
    loading: !current,
    error: current ? state.error : '',
    retry: () => setAttempt(n => n + 1),
  };
}
