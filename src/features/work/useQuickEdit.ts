import { useCallback } from 'react';
import { useCatalog } from '../../app/catalog';
import type { Work } from '../../core/api';
import { editWork } from '../../core/editWork';

/** One small change to a work from a card. */
export function useQuickEdit() {
  const { act } = useCatalog();
  return useCallback(
    (work: Work, patch: Partial<Pick<Work, 'status' | 'favorite'>>) => void act(() => editWork(work, patch)),
    [act],
  );
}
