import { useCallback } from 'react';
import { useCatalog } from '../../app/catalog';
import { api, type Work } from '../../core/api';

/** One small change to a work from a card, using the revision the card shows. */
export function useQuickEdit() {
  const { act } = useCatalog();
  return useCallback(
    (work: Work, patch: Partial<Pick<Work, 'status' | 'favorite'>>) =>
      void act(() => api(`/works/${encodeURIComponent(work.id)}`, { revision: work.revision, ...patch })),
    [act],
  );
}
