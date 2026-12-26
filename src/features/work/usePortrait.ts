import { useEffect, useState } from 'react';
import { readApi } from '../../core/api';
import type { Artwork } from './exploration';

export type PersonPortrait = { image: Artwork | null; source: string | null };

/**
 * The photograph of a voice actor, which Core looks for on Bangumi. It comes when it comes: the page never waits for
 * it, and without one, or without a connection, the initials stay.
 */
export function usePortrait(id: string, wanted: boolean): PersonPortrait | null {
  const [found, setFound] = useState<(PersonPortrait & { id: string }) | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    readApi<PersonPortrait>(`/people/${encodeURIComponent(id)}/portrait`, controller.signal)
      .then(portrait => {
        if (!controller.signal.aborted) setFound({ ...portrait, id });
      })
      .catch(() => {
        /* The initials are answer enough. */
      });
    return () => controller.abort();
  }, [id, wanted]);
  return found?.id === id ? found : null;
}
