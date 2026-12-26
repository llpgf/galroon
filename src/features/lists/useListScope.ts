import { useEffect, useRef, useState } from 'react';
import { api } from '../../core/api';
import type { ListMember } from './AddToList';

/** More works than this don't go into a list at once. */
export const LIST_LIMIT = 10000;
/** Asks Core which works a selection or filter covers right now. An answer for an older view is dropped. */
export function useListScope(viewKey: string) {
  const [members, setMembers] = useState<ListMember[] | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const epoch = useRef(0);
  useEffect(() => {
    setError('');
    return () => {
      epoch.current++;
    };
  }, [viewKey]);
  const ask = async (query: unknown, viewToken: string, ids?: string[]) => {
    const mine = ++epoch.current;
    setBusy(true);
    setError('');
    try {
      const response = await api<{ members: ListMember[] }>('/collection/selection', {
        query,
        view_token: viewToken,
        ...(ids ? { ids } : {}),
      });
      if (mine === epoch.current) return response.members;
    } catch (e) {
      if (mine === epoch.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const open = async (query: unknown, viewToken: string, ids?: string[]) => {
    const found = await ask(query, viewToken, ids);
    if (found) setMembers(found);
  };
  return { members, busy, error, ask, open, close: () => setMembers(null) };
}
